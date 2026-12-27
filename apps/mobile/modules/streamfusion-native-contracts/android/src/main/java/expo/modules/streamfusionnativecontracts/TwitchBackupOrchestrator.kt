package expo.modules.streamfusionnativecontracts

import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import kotlin.math.min
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

private const val BACKUP_WAIT_MS = 2_500L

internal class TwitchAdMediaQuarantine {
  private val blocked = mutableMapOf<String, MutableSet<String>>()

  @Synchronized
  fun observe(scope: String, marked: Boolean, mediaUrls: Set<String>): Boolean {
    if (marked && mediaUrls.isNotEmpty()) blocked.getOrPut(scope) { mutableSetOf() }.addAll(mediaUrls)
    return marked || rejects(mediaUrls)
  }

  @Synchronized
  fun rejects(mediaUrls: Set<String>): Boolean = blocked.values.any { urls -> mediaUrls.any(urls::contains) }

  @Synchronized
  fun endEpisode(scope: String) { blocked.remove(scope) }
}

internal class TwitchBackupOrchestrator(
  sourceUri: String,
  requestedChannel: String?,
  private val transport: TwitchBackupTransport = TwitchBackupHttp(),
  private val executor: ExecutorService = Executors.newSingleThreadExecutor(),
  private val now: () -> Long = System::currentTimeMillis,
  private val quarantine: TwitchAdMediaQuarantine = TwitchAdMediaQuarantine(),
  private val protected: Boolean = false,
  private val fetches: ExecutorService = Executors.newCachedThreadPool { task ->
    Thread(task, "twitch-backup-search").apply { isDaemon = true }
  },
) {
  private enum class OutputSource { ORIGINAL, BACKUP }

  private data class Backup(
    val playerType: String,
    val rendition: TwitchRendition,
    val playlist: String,
    val fetchedAt: Long,
    val sequenceOffset: Long = 0,
    val discontinuityOffset: Long = 0,
  )

  private data class Continuation(val sequenceOffset: Long, val discontinuityOffset: Long)

  private class RenditionState {
    var candidate: Backup? = null
    var served: Backup? = null
    var searching = false
    var search: Future<*>? = null
    var misses = 0
    var nextRetryAt = 0L
    var cleanPolls = 0
    var cleanSince: Long? = null
    var lastCleanEnd: Long? = null
    var preloaded = false
    var outputStart: Long? = null
    var outputEnd: Long? = null
    var outputDiscontinuity = 0L
    var holding = false
    var unsafeEnd: Long? = null
    var outputSource = OutputSource.ORIGINAL
    var lastOutput: String? = null
    var liveShift: Long? = null
    var originalSequenceOffset = 0L
    var originalDiscontinuityOffset = 0L
  }

  private val playerTypes = listOf("embed", "popout", "autoplay", "picture-by-picture", "thunderdome")
  private val channel = (requestedChannel?.takeIf { it.matches(Regex("[A-Za-z0-9_]{1,25}")) }
    ?: TwitchBackupPlaylist.channelFromUsher(sourceUri))?.lowercase(Locale.US)
  private val originalUsher = sourceUri.takeIf { TwitchBackupPlaylist.channelFromUsher(it) != null }
  private val renditions = mutableMapOf<String, TwitchRendition>()
  private val states = mutableMapOf<String, RenditionState>()
  private val masters = mutableMapOf<String, Pair<Long, Future<List<TwitchRendition>>>>()
  @Volatile private var disposed = false

  init {
    channel?.let { login -> playerTypes.forEach { masterOf(login, it) } }
  }

  fun process(uri: String, playlist: String): PlaybackPlaylistFilter.Result {
    awaitBackupFor(uri, playlist)
    refreshServedBackup(uri)
    return filter(uri, playlist)
  }

  /**
   * Fetches the served backup while Media3 waits for this playlist, so every answer carries the
   * backup's live edge. A backup answered from an older fetch stops growing, and the player
   * catches up with it and stalls.
   */
  private fun refreshServedBackup(uri: String) {
    val (state, served) = synchronized(this) {
      if (disposed) return
      val state = states[scopeOf(renditions[uri], uri)] ?: return
      val served = state.served?.takeIf { now() - it.fetchedAt >= 1_000 } ?: return
      state to served
    }
    val refreshed = runCatching { transport.text(served.rendition.url) }.getOrNull()
      ?.takeIf { !PlaybackPlaylistFilter.hasAds(it) && TwitchBackupPlaylist.hasPlayableSegment(it) }
      ?.let { TwitchBackupPlaylist.absoluteMedia(it, served.rendition.url) }
      ?.takeIf { compatibleProtection(it) && TwitchBackupPlaylist.aligned(served.playlist, it) }
    synchronized(this) {
      if (disposed || state.served !== served) return
      if (refreshed == null || containsBlockedMedia(refreshed, served.rendition.url)) {
        state.served = null
        state.nextRetryAt = 0
      } else {
        state.served = served.copy(playlist = refreshed, fetchedAt = now())
      }
    }
  }

  /**
   * An ad playlist without a ready backup would be answered with held media, and Media3 asks
   * again only a target duration later, so the picture freezes. Waiting briefly for the search
   * lets this same response carry the backup.
   */
  private fun awaitBackupFor(uri: String, playlist: String) {
    val search = startSearchFor(uri, playlist) ?: return
    try {
      search.get(BACKUP_WAIT_MS, TimeUnit.MILLISECONDS)
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
    } catch (_: Exception) {
      return
    }
  }

  @Synchronized
  private fun startSearchFor(uri: String, playlist: String): Future<*>? {
    if (disposed || channel == null || TwitchBackupPlaylist.isMaster(playlist)) return null
    val unsafe = PlaybackPlaylistFilter.hasAds(playlist) ||
      quarantine.rejects(TwitchBackupPlaylist.mediaUrls(playlist, uri))
    if (!unsafe) return null
    val target = renditions[uri]
    val state = states.getOrPut(scopeOf(target, uri)) { RenditionState() }
    val moment = now()
    if (playableBackup(state, moment) != null || freshCandidate(state, moment) != null) return null
    scheduleSearch(state, target)
    return state.search.takeIf { state.searching }
  }

  @Synchronized
  private fun filter(uri: String, playlist: String): PlaybackPlaylistFilter.Result {
    if (disposed) return PlaybackPlaylistFilter.rewrite(playlist, "strip")
    if (TwitchBackupPlaylist.isMaster(playlist)) {
      renditions.clear()
      TwitchBackupPlaylist.renditions(playlist, uri).forEach { renditions[it.url] = it }
      return PlaybackPlaylistFilter.Result(false, false, "Twitch master playlist observed.", playlist)
    }
    val marked = PlaybackPlaylistFilter.hasAds(playlist)
    val target = renditions[uri]
    val scope = scopeOf(target, uri)
    val quarantineScope = target?.let { "${it.resolution}:${it.frameRate}:${it.codecs}" } ?: "unknown"
    val state = states.getOrPut(scope) { RenditionState() }
    val moment = now()
    val unsafe = quarantine.observe(quarantineScope, marked, TwitchBackupPlaylist.mediaUrls(playlist, uri))
    if (!unsafe) {
      state.cleanSince = state.cleanSince ?: moment
      state.cleanPolls++
      val cleanStable = state.cleanPolls >= 2 && moment - state.cleanSince!! >= 20_000
      var media = playlist
      if (state.outputSource == OutputSource.BACKUP) {
        if (!cleanStable) {
          val backup = playableBackup(state, moment)
          if (backup != null) return backed(state, backup, false, "Waiting for stable clean Twitch media.")
          return held(state, playlist, false, "Waiting for a fresh backup before original recovery.")
        }
        val sameRendition = sameRendition(state.served?.rendition, target)
        state.served = null
        state.candidate = null
        resumeOriginal(state, playlist, sameRendition)
      } else if (state.holding) {
        media = state.unsafeEnd?.let { TwitchBackupPlaylist.dropBefore(playlist, it) } ?: playlist
        if (state.lastOutput != null && startsPastThePlayer(state, media)) resumeOriginal(state, media, true)
      } else if (channel != null && !state.preloaded) {
        state.preloaded = true
        scheduleSearch(state, target)
      }
      state.lastCleanEnd = TwitchBackupPlaylist.endSequence(playlist)
      if (cleanStable && !state.searching) {
        quarantine.endEpisode(quarantineScope)
        state.cleanPolls = 0
        state.cleanSince = null
      }
      val output = if (
        state.outputSource == OutputSource.ORIGINAL &&
        state.originalSequenceOffset == 0L &&
        state.originalDiscontinuityOffset == 0L
      ) media else TwitchBackupPlaylist.rebase(
        media,
        state.originalSequenceOffset,
        state.originalDiscontinuityOffset,
      ) ?: media
      val emitted = emit(state, output)
      return PlaybackPlaylistFilter.Result(false, emitted != playlist, "No Twitch ad markers in this playlist.", emitted)
    }

    state.cleanPolls = 0
    state.cleanSince = null
    state.unsafeEnd = TwitchBackupPlaylist.endSequence(playlist) ?: state.unsafeEnd
    val candidate = freshCandidate(state, moment)
    if (candidate != null) {
      val continued = continuation(
        state,
        candidate.playlist,
        state.lastCleanEnd ?: TwitchBackupPlaylist.sequence(playlist),
        sameRendition(candidate.rendition, target),
      )
      if (continued != null) {
        state.served = candidate.copy(
          sequenceOffset = continued.sequenceOffset,
          discontinuityOffset = continued.discontinuityOffset,
        )
        state.outputSource = OutputSource.BACKUP
      }
      state.candidate = null
    }
    val backup = playableBackup(state, moment)
    if (backup != null) {
      return backed(state, backup, true, "Ads detected; using verified clean Twitch backup (${backup.playerType}).")
    }
    state.served = null
    scheduleSearch(state, target)
    return held(state, playlist, true, "Ads detected; held unsafe media while searching for a clean backup.")
  }

  @Synchronized
  fun dispose() {
    if (disposed) return
    disposed = true
    states.clear()
    renditions.clear()
    synchronized(masters) { masters.clear() }
    executor.shutdownNow()
    fetches.shutdownNow()
    transport.cancel()
  }

  private fun resumeOriginal(state: RenditionState, playlist: String, sameRendition: Boolean) {
    val continued = continuation(state, playlist, null, sameRendition)
    state.originalSequenceOffset = continued?.sequenceOffset ?: 0
    state.originalDiscontinuityOffset = continued?.discontinuityOffset
      ?: (state.outputDiscontinuity + 1 - TwitchBackupPlaylist.discontinuitySequence(playlist))
    state.outputSource = OutputSource.ORIGINAL
  }

  private fun startsPastThePlayer(state: RenditionState, playlist: String): Boolean {
    val start = TwitchBackupPlaylist.sequence(playlist)?.plus(state.originalSequenceOffset) ?: return false
    return start > (state.outputEnd ?: return false)
  }

  /**
   * How [playlist] continues at the segment the player loads next. While its window still holds
   * that moment of the stream, its segments keep the numbers of the same moments. Twitch serves
   * the same bytes for a live segment on every playerType, so a playlist of the same rendition then
   * carries on the player's timeline; Twitch's clocks for it differ by up to a second, which would
   * make Media3 drop frames after a discontinuity. When a hold outlasted the window, its first
   * segment takes the next number after a discontinuity.
   */
  private fun continuation(state: RenditionState, playlist: String, start: Long?, sameRendition: Boolean): Continuation? {
    val sequence = TwitchBackupPlaylist.sequence(playlist) ?: return null
    val next = state.outputEnd ?: start ?: return null
    val aligned = state.liveShift
      ?.let { shift -> TwitchBackupPlaylist.liveSequence(playlist)?.plus(shift)?.minus(sequence) }
      ?.takeIf { it <= next - sequence }
    val discontinuities = if (aligned != null && sameRendition) 0 else 1
    return Continuation(
      aligned ?: (next - sequence),
      state.outputDiscontinuity + discontinuities - TwitchBackupPlaylist.discontinuitySequence(playlist),
    )
  }

  private fun sameRendition(a: TwitchRendition?, b: TwitchRendition?): Boolean = a != null && b != null &&
    a.resolution == b.resolution && a.frameRate == b.frameRate && a.codecs == b.codecs

  private fun scopeOf(target: TwitchRendition?, uri: String): String =
    target?.let { "${it.resolution}:${it.frameRate}:${it.codecs}" } ?: uri

  private fun freshCandidate(state: RenditionState, moment: Long): Backup? = state.candidate?.takeIf {
    moment - it.fetchedAt <= 8_000 && !containsBlockedMedia(it.playlist, it.rendition.url)
  }

  private fun playableBackup(state: RenditionState, moment: Long): Backup? {
    val backup = state.served ?: return null
    return backup.takeIf { moment - it.fetchedAt <= 12_000 &&
      !containsBlockedMedia(it.playlist, it.rendition.url) }
  }

  private fun containsBlockedMedia(playlist: String, baseUrl: String): Boolean =
    quarantine.rejects(TwitchBackupPlaylist.mediaUrls(playlist, baseUrl))

  private fun backed(state: RenditionState, backup: Backup, ad: Boolean, diagnostic: String): PlaybackPlaylistFilter.Result {
    val output = TwitchBackupPlaylist.rebase(
      backup.playlist,
      backup.sequenceOffset,
      backup.discontinuityOffset,
    ) ?: return held(state, backup.playlist, ad, "Verified backup could not be aligned; holding media.")
    return PlaybackPlaylistFilter.Result(ad, true, diagnostic, emit(state, output))
  }

  /**
   * Media3 ignores a refresh whose window starts before the last one, so media that resumes
   * after a hold starts where the hold ended. A window wholly before that point passes through
   * untouched, which lets Media3 report a real sequence reset.
   */
  private fun emit(state: RenditionState, playlist: String): String {
    val floor = state.outputStart
    val start = TwitchBackupPlaylist.sequence(playlist)
    val end = TwitchBackupPlaylist.endSequence(playlist)
    if (floor != null && start != null && end != null && start < floor && end <= floor) return playlist
    val output = if (floor == null) playlist else TwitchBackupPlaylist.dropBefore(playlist, floor)
    state.outputStart = TwitchBackupPlaylist.sequence(output)
    state.outputEnd = TwitchBackupPlaylist.endSequence(output)
    state.outputDiscontinuity = TwitchBackupPlaylist.endDiscontinuitySequence(output)
    if (output.contains("#EXTINF:")) {
      state.liveShift = TwitchBackupPlaylist.liveSequence(playlist)?.let { live -> start?.minus(live) }
      state.lastOutput = output
      state.holding = false
      state.unsafeEnd = null
    }
    return output
  }

  /**
   * Holds media in an empty window at the segment the player loads next. The player keeps
   * playing what it buffered, and media that follows continues at that segment. A window that
   * moved past it would make Media3 reload the stream to a black picture. Before anything has
   * played, the window follows Twitch so Media3 does not report a stuck playlist.
   */
  private fun held(state: RenditionState, playlist: String, ad: Boolean, diagnostic: String): PlaybackPlaylistFilter.Result {
    val live = TwitchBackupPlaylist.endSequence(playlist)
    val start = if (state.lastOutput == null) listOfNotNull(state.outputEnd, live).maxOrNull() else state.outputEnd ?: live
    state.holding = true
    if (start != null) {
      state.outputStart = start
      state.outputEnd = start
    }
    return PlaybackPlaylistFilter.Result(ad, true, diagnostic, PlaybackPlaylistFilter.holdUnsafeMediaPlaylist(playlist, start))
  }

  private fun scheduleSearch(state: RenditionState, target: TwitchRendition?) {
    if (channel == null || state.searching || disposed || now() < state.nextRetryAt) return
    state.searching = true
    try {
      state.search = executor.submit {
        if (disposed) return@submit
        val found = runCatching { findBackup(target) }.getOrNull()
        synchronized(this) {
          if (disposed) return@synchronized
          state.searching = false
          if (found != null) {
            state.candidate = found
            state.misses = 0
            state.nextRetryAt = 0
          } else {
            state.misses++
            state.nextRetryAt = now() + min(2_000L shl min(state.misses - 1, 3), 10_000L)
          }
        }
      }
    } catch (_: RejectedExecutionException) {
      state.searching = false
    }
  }

  /**
   * Asks every playerType at once and takes the first clean one in [playerTypes] order, so a
   * search costs one round of requests instead of one per playerType that has ads.
   */
  private fun findBackup(target: TwitchRendition?): Backup? {
    val login = channel ?: return null
    val searches = playerTypes.map { playerType -> fetches.submit(Callable { exactBackup(login, playerType, target) }) }
    val deferred = mutableListOf<Pair<String, TwitchRendition>>()
    try {
      for (search in searches) {
        val (found, others) = search.get()
        if (found != null) return found
        deferred += others
      }
    } finally {
      searches.forEach { it.cancel(true) }
    }
    for ((playerType, rendition) in deferred) {
      val prepared = inspect(playerType, rendition)
      if (prepared != null) return prepared
    }
    return null
  }

  private fun exactBackup(
    login: String,
    playerType: String,
    target: TwitchRendition?,
  ): Pair<Backup?, List<Pair<String, TwitchRendition>>> {
    val ranked = TwitchBackupPlaylist.ranked(loadMaster(login, playerType), target)
    val exact = ranked.filter { target == null || it.resolution == target.resolution }
    val found = exact.firstNotNullOfOrNull { inspect(playerType, it) }
    return found to ranked.filterNot { it in exact }.map { playerType to it }
  }

  private fun loadMaster(login: String, playerType: String): List<TwitchRendition> =
    runCatching { masterOf(login, playerType).get() }.getOrDefault(emptyList())

  /**
   * One fetch of [playerType]'s renditions, shared by every search for 15 seconds. The first starts
   * with the player, so the search for a preroll finds them ready. A fetch that found nothing is
   * tried again.
   */
  private fun masterOf(login: String, playerType: String): Future<List<TwitchRendition>> = synchronized(masters) {
    masters[playerType]
      ?.takeIf { (fetchedAt, fetch) -> now() - fetchedAt < 15_000 && !(fetch.isDone && loaded(fetch).isEmpty()) }
      ?.second
      ?: fetches.submit(Callable { fetchMaster(login, playerType) }).also { masters[playerType] = now() to it }
  }

  private fun loaded(fetch: Future<List<TwitchRendition>>): List<TwitchRendition> =
    runCatching { fetch.get() }.getOrDefault(emptyList())

  private fun fetchMaster(login: String, playerType: String): List<TwitchRendition> {
    if (disposed) return emptyList()
    val token = transport.token(login, playerType) ?: return emptyList()
    val masterUrl = usherUrl(login, token) ?: return emptyList()
    val master = transport.text(masterUrl) ?: return emptyList()
    return TwitchBackupPlaylist.renditions(master, masterUrl)
  }

  private fun inspect(playerType: String, rendition: TwitchRendition): Backup? {
    if (Thread.currentThread().isInterrupted) return null
    val playlist = transport.text(rendition.url) ?: return null
    if (PlaybackPlaylistFilter.hasAds(playlist) || !TwitchBackupPlaylist.hasPlayableSegment(playlist)) return null
    val absolute = TwitchBackupPlaylist.absoluteMedia(playlist, rendition.url) ?: return null
    if (!compatibleProtection(absolute)) return null
    if (TwitchBackupPlaylist.sequence(absolute) == null) return null
    if (containsBlockedMedia(absolute, rendition.url)) return null
    return Backup(playerType, rendition, absolute, now())
  }

  private fun usherUrl(login: String, token: Pair<String, String>): String? {
    val base = originalUsher?.toHttpUrlOrNull()?.newBuilder()
      ?: "https://usher.ttvnw.net/api/channel/hls/$login.m3u8".toHttpUrlOrNull()?.newBuilder()
      ?: return null
    base.removeAllQueryParameters("parent_domains")
    base.removeAllQueryParameters("referrer")
    base.setQueryParameter("sig", token.first)
    base.setQueryParameter("token", token.second)
    base.setQueryParameter("allow_source", "true")
    base.setQueryParameter("allow_audio_only", "true")
    base.setQueryParameter("playlist_include_framerate", "true")
    if (protected) {
      base.setQueryParameter("cdm", "wv")
      base.setQueryParameter("player_backend", "mediaplayer")
      base.setQueryParameter("supported_codecs", "h264")
    }
    return base.build().toString()
  }

  private fun compatibleProtection(playlist: String): Boolean = !protected ||
    playlist.lineSequence().any { it.startsWith("#EXT-X-MAP:") && it.contains("URI=\"https://") }
}
