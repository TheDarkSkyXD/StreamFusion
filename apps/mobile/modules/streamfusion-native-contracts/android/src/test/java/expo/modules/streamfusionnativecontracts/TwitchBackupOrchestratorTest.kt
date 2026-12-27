package expo.modules.streamfusionnativecontracts

import android.net.Uri
import androidx.media3.exoplayer.hls.playlist.HlsMediaPlaylist
import androidx.media3.exoplayer.hls.playlist.HlsPlaylistParser
import java.io.ByteArrayInputStream
import java.util.concurrent.AbstractExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class TwitchBackupOrchestratorTest {
  private val source = "https://usher.ttvnw.net/api/channel/hls/streamer.m3u8?parent_domains=twitch.tv"
  private val media = "https://origin.example/live/720p.m3u8"
  private val backupMedia = "https://backup.example/live/720p.m3u8"
  private val master = """
    #EXTM3U
    #EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,FRAME-RATE=60.0,CODECS="avc1.4d401f,mp4a.40.2"
    $media
  """.trimIndent()
  private val backupMaster = """
    #EXTM3U
    #EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,FRAME-RATE=60.0,CODECS="avc1.4d401f,mp4a.40.2"
    $backupMedia
  """.trimIndent()
  private val clean = """
    #EXTM3U
    #EXT-X-TARGETDURATION:2
    #EXT-X-MEDIA-SEQUENCE:100
    #EXTINF:2.0,
    live100.ts
    #EXTINF:2.0,
    live101.ts
  """.trimIndent()
  private val ad = """
    #EXTM3U
    #EXT-X-TARGETDURATION:2
    #EXT-X-MEDIA-SEQUENCE:0
    #EXT-X-DATERANGE:CLASS="twitch-stitched-ad"
    #EXTINF:2.0,
    commercial.ts
  """.trimIndent()

  @Test fun inlineWidevineKeysAndInitializationMapsSurviveBackupRewriting() {
    val playlist = clean.replace("#EXTINF:2.0,", "#EXT-X-MAP:URI=\"init.mp4\"\n#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,URI=\"data:text/plain;base64,AQID\",KEYFORMAT=\"urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed\"\n#EXTINF:2.0,")
    val rewritten = TwitchBackupPlaylist.absoluteMedia(playlist, backupMedia)
    assertEquals(playlist.replace("URI=\"init.mp4\"", "URI=\"https://backup.example/live/init.mp4\"")
      .replace("live100.ts", "https://backup.example/live/live100.ts")
      .replace("live101.ts", "https://backup.example/live/live101.ts"), rewritten)
  }

  @Test fun protectedBackupForcesWidevineMasterAndPreservesKeylessInitialization() {
    val protectedClean = clean.replace("#EXTINF:2.0,", "#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:2.0,")
    val transport = FakeTransport(backupMaster, protectedClean)
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), protected = true)
    try {
      orchestrator.process(source, master)
      orchestrator.process(media, protectedClean)
      val result = orchestrator.process(media, ad)
      val request = transport.requestedMasterUrl.toHttpUrl()
      assertEquals("wv", request.queryParameter("cdm"))
      assertEquals("mediaplayer", request.queryParameter("player_backend"))
      assertEquals("h264", request.queryParameter("supported_codecs"))
      assertTrue(result.playlist.contains("#EXT-X-MAP:URI=\"https://backup.example/live/init.mp4\""))
      assertFalse(result.playlist.contains("#EXT-X-KEY:"))
      assertTrue(result.playlist.contains("https://backup.example/live/live100.ts"))
    } finally { orchestrator.dispose() }
  }

  @Test fun protectedBackupRejectsMissingInitializationOnCandidate() {
    val noMap = TwitchBackupOrchestrator(source, null, FakeTransport(backupMaster, clean), InlineExecutor(), protected = true)
    try {
      noMap.process(source, master)
      noMap.process(media, clean)
      assertFalse(noMap.process(media, ad).playlist.contains("live100.ts"))
    } finally { noMap.dispose() }
  }

  @Test fun protectedRefreshPreservesRotatedMapAndInlineKeyThenHoldsWhenInitializationDisappears() {
    val first = clean.replace("#EXT-X-MEDIA-SEQUENCE:100", "#EXT-X-MEDIA-SEQUENCE:100\n#EXT-X-MAP:URI=\"init-one.mp4\"\n#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,URI=\"data:text/plain;base64,AQ==\",KEYFORMAT=\"urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed\"")
    val transport = FakeTransport(backupMaster, first)
    var time = 1000L
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time }, protected = true)
    try {
      orchestrator.process(source, master)
      orchestrator.process(media, first)
      assertTrue(orchestrator.process(media, ad).playlist.contains("init-one.mp4"))
      transport.backupPlaylist = first.replace("init-one.mp4", "init-two.mp4").replace("AQ==", "Ag==")
      time += 3000
      orchestrator.process(media, ad)
      val rotated = orchestrator.process(media, ad).playlist
      assertTrue(rotated.contains("#EXT-X-MAP:URI=\"https://backup.example/live/init-two.mp4\""))
      assertTrue(rotated.contains("URI=\"data:text/plain;base64,Ag==\""))
      transport.backupPlaylist = clean
      time += 3000
      orchestrator.process(media, ad)
      assertFalse(orchestrator.process(media, ad).playlist.contains("#EXTINF:"))
    } finally { orchestrator.dispose() }
  }

  @Test fun verifiedBackupReplacesAdWithAbsoluteUris() {
    val transport = FakeTransport(backupMaster, clean)
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor())
    assertEquals(master, orchestrator.process(source, master).playlist)
    orchestrator.process(media, clean)
    val result = orchestrator.process(media, ad)
    assertTrue(result.adsDetected)
    assertTrue(result.playlist.contains("https://backup.example/live/live100.ts"))
    assertTrue(result.playlist.contains("#EXT-X-MEDIA-SEQUENCE:102"))
    val parsed = parseMedia(result.playlist)
    assertEquals(102L, parsed.mediaSequence)
    assertEquals(1, parsed.discontinuitySequence)
    assertFalse(result.playlist.contains("commercial.ts"))
    assertEquals("streamer", transport.channel)
    assertTrue(transport.requestedMasterUrl.contains("sig=signature"))
    assertFalse(transport.requestedMasterUrl.contains("parent_domains"))
    orchestrator.dispose()
  }

  @Test fun missingBackupHoldsUnsafeMediaThenAllowsCleanRecovery() {
    val transport = FakeTransport(null, null)
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor())
    orchestrator.process(source, master)
    val held = orchestrator.process(media, ad)
    assertTrue(held.adsDetected)
    assertFalse(held.playlist.contains("commercial.ts"))
    assertFalse(held.playlist.contains("#EXTINF"))
    assertEquals(clean, orchestrator.process(media, clean).playlist)
    orchestrator.dispose()
    assertTrue(transport.cancelled)
  }

  @Test fun anAdWithoutABackupResumesTheStreamAtThePlayersNextSegment() {
    val orchestrator = TwitchBackupOrchestrator(source, null, FakeTransport(null, null), InlineExecutor())
    try {
      orchestrator.process(source, master)
      val outputs = listOf(
        timedWindow(100, "live", size = 8),
        timedWindow(103, "live", adFrom = 106, size = 8),
        timedWindow(106, "live", adFrom = 106, size = 8),
        timedWindow(114, "live", size = 8),
      ).map { orchestrator.process(media, it).playlist }
      assertEquals((100L..107L).map { "live$it.ts" } + (114L..121L).map { "live$it.ts" }, played(outputs))
      assertTrue(parseMedia(outputs.last()).discontinuitySequence > parseMedia(outputs.first()).discontinuitySequence)
    } finally { orchestrator.dispose() }
  }

  @Test fun aPrerollWithoutABackupKeepsMedia3Refreshing() {
    val orchestrator = TwitchBackupOrchestrator(source, null, FakeTransport(null, null), InlineExecutor())
    try {
      orchestrator.process(source, master)
      val first = parseMedia(orchestrator.process(media, timedWindow(100, "live", adFrom = 100)).playlist)
      val second = parseMedia(orchestrator.process(media, timedWindow(103, "live", adFrom = 100)).playlist)
      assertTrue(second.isNewerThan(first))
    } finally { orchestrator.dispose() }
  }

  @Test fun aBackupFoundDuringAHoldPlaysTheMomentsTheAdCovered() {
    var time = 1_000L
    val transport = FakeTransport(backupMaster, null)
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time })
    try {
      orchestrator.process(source, master)
      val outputs = mutableListOf(
        orchestrator.process(media, timedWindow(100, "live", size = 8)).playlist,
        orchestrator.process(media, timedWindow(103, "live", adFrom = 106, size = 8)).playlist,
      )
      transport.backupPlaylist = timedWindow(104, "backup", size = 8)
      time += 5_000
      outputs += orchestrator.process(media, timedWindow(104, "live", adFrom = 106, size = 8)).playlist
      assertEquals(
        (100L..107L).map { "live$it.ts" } + (108L..111L).map { "https://backup.example/live/backup$it.ts" },
        played(outputs),
      )
    } finally { orchestrator.dispose() }
  }

  @Test fun aBackupWithItsOwnNumberingContinuesAfterTheHold() {
    var time = 1_000L
    val transport = FakeTransport(backupMaster, null)
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time })
    try {
      orchestrator.process(source, master)
      val outputs = mutableListOf(
        orchestrator.process(media, twitchWindow(100)).playlist,
        orchestrator.process(media, twitchWindow(101, adFrom = 104)).playlist,
      )
      transport.backupPlaylist = twitchWindow(200).replace("live", "backup")
      time += 10_000
      outputs += orchestrator.process(media, twitchWindow(102, adFrom = 104)).playlist
      assertEquals(
        (100L..103L).map { "live$it.ts" } + (200L..203L).map { "https://backup.example/live/backup$it.ts" },
        played(outputs),
      )
    } finally { orchestrator.dispose() }
  }

  @Test fun aPrerollIsAnsweredWithTheBackupFoundForIt() {
    val transport = FakeTransport(backupMaster, twitchWindow(200).replace("live", "backup"))
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, Executors.newSingleThreadExecutor())
    try {
      orchestrator.process(source, master)
      val answer = orchestrator.process(media, twitchWindow(100, adFrom = 100))
      assertTrue(answer.playlist, answer.playlist.contains("backup200.ts"))
    } finally { orchestrator.dispose() }
  }

  @Test fun anAdAfterThePreloadedBackupWentStaleIsAnsweredWithAFreshOne() {
    var time = 1_000L
    val transport = FakeTransport(backupMaster, twitchWindow(200).replace("live", "backup"))
    val executor = Executors.newSingleThreadExecutor()
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, executor, { time })
    try {
      orchestrator.process(source, master)
      val before = orchestrator.process(media, twitchWindow(100)).playlist
      executor.submit {}.get()
      time += 60_000
      val answer = orchestrator.process(media, twitchWindow(101, adFrom = 104)).playlist
      assertTrue(answer, answer.contains("backup200.ts"))
      played(listOf(before, answer))
    } finally { orchestrator.dispose() }
  }

  @Test fun aBackupContinuesAtTheSameMomentOfTheStream() {
    val transport = FakeTransport(backupMaster, timedWindow(101, "backup"))
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor())
    try {
      orchestrator.process(source, master)
      val before = orchestrator.process(media, timedWindow(100, "live")).playlist
      val answer = orchestrator.process(media, timedWindow(101, "live", adFrom = 104)).playlist
      val parsed = parseMedia(answer)
      assertEquals(101L, parsed.mediaSequence)
      assertEquals("https://backup.example/live/backup104.ts", parsed.segments.last().url)
      played(listOf(before, answer))
    } finally { orchestrator.dispose() }
  }

  @Test fun theOriginalResumesAtTheSameMomentOfTheStream() {
    var time = 1_000L
    val transport = FakeTransport(backupMaster, timedWindow(101, "backup", size = 8))
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time })
    try {
      orchestrator.process(source, master)
      orchestrator.process(media, timedWindow(100, "live"))
      orchestrator.process(media, timedWindow(101, "live", adFrom = 104))
      time += 1_000
      orchestrator.process(media, timedWindow(105, "live"))
      time += 20_000
      val resumed = parseMedia(orchestrator.process(media, timedWindow(106, "live")).playlist)
      assertEquals(106L, resumed.mediaSequence)
      assertEquals("live106.ts", resumed.segments.first().url)
    } finally { orchestrator.dispose() }
  }

  @Test fun theOriginalResumesSeamlesslyAfterTwitchRetimesIt() {
    var time = 1_000L
    val transport = FakeTransport(backupMaster, timedWindow(101, "backup", size = 12))
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time })
    try {
      orchestrator.process(source, master)
      val outputs = mutableListOf(
        orchestrator.process(media, timedWindow(100, "live", size = 8)).playlist,
        orchestrator.process(media, timedWindow(101, "live", adFrom = 104, size = 8)).playlist,
      )
      time += 1_000
      outputs += orchestrator.process(media, retimedWindow(4, "original")).playlist
      time += 20_000
      outputs += orchestrator.process(media, retimedWindow(6, "original")).playlist
      assertEquals(
        (100L..107L).map { "live$it.ts" } +
          (108L..112L).map { "https://backup.example/live/backup$it.ts" } +
          (9L..13L).map { "original$it.ts" },
        played(outputs),
      )
      assertEquals(listOf(0), outputs.map { parseMedia(it).discontinuitySequence }.distinct())
      outputs.forEach { assertFalse(it, it.contains("#EXT-X-DISCONTINUITY\n")) }
    } finally { orchestrator.dispose() }
  }

  @Test fun aBackupOfAnotherRenditionStartsANewTimeline() {
    val otherMaster = backupMaster.replace("RESOLUTION=1280x720,FRAME-RATE=60.0", "RESOLUTION=1920x1080,FRAME-RATE=60.0")
    val orchestrator = TwitchBackupOrchestrator(source, null, FakeTransport(otherMaster, timedWindow(101, "backup")), InlineExecutor())
    try {
      orchestrator.process(source, master)
      val before = orchestrator.process(media, timedWindow(100, "live")).playlist
      val answer = orchestrator.process(media, timedWindow(101, "live", adFrom = 104)).playlist
      assertTrue(answer, answer.contains("backup104.ts"))
      assertTrue(parseMedia(answer).discontinuitySequence > parseMedia(before).discontinuitySequence)
    } finally { orchestrator.dispose() }
  }

  /**
   * A playlist Twitch numbers from zero after an ad. Its segment [start] is the stream segment
   * everyone else numbers [start] + 104, and its clock reads 1.235 seconds early, closer to the
   * segment before.
   */
  private fun retimedWindow(start: Long, name: String) = buildString {
    append("#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:$start\n")
    append("#EXT-X-TWITCH-LIVE-SEQUENCE:${start + 104}\n")
    for (sequence in start until start + 8) {
      val moment = java.time.Instant.ofEpochSecond(1_700_000_000 + (sequence + 104) * 2).minusMillis(1_235)
      append("#EXT-X-PROGRAM-DATE-TIME:$moment\n#EXTINF:2.000,live\n$name$sequence.ts\n")
    }
  }.trimEnd()

  private fun timedWindow(start: Long, name: String, adFrom: Long = Long.MAX_VALUE, size: Int = 4) = buildString {
    append("#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:$start\n#EXT-X-TWITCH-LIVE-SEQUENCE:$start\n")
    for (sequence in start until start + size) {
      append("#EXT-X-PROGRAM-DATE-TIME:${java.time.Instant.ofEpochSecond(1_700_000_000 + sequence * 2)}\n")
      if (sequence >= adFrom) append("#EXTINF:2.000,Amazon|ad\nad$sequence.ts\n")
      else append("#EXTINF:2.000,live\n$name$sequence.ts\n")
    }
  }.trimEnd()

  @Test fun aServedBackupFollowsItsLiveEdgeWhileASearchIsQueued() {
    var time = 1_000L
    val transport = FakeTransport(backupMaster, timedWindow(100, "backup", size = 8))
    val executor = QueuedExecutor()
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, executor, { time })
    try {
      orchestrator.process(source, master)
      val outputs = mutableListOf(orchestrator.process(media, timedWindow(100, "live")).playlist)
      executor.queued.removeAt(0).run()
      outputs += orchestrator.process(media, timedWindow(101, "live", adFrom = 104)).playlist
      transport.backupPlaylist = timedWindow(104, "backup", size = 8)
      time += 4_000
      outputs += orchestrator.process(media, timedWindow(103, "live", adFrom = 104)).playlist
      assertEquals(
        (100L..103L).map { "live$it.ts" } + (104L..111L).map { "https://backup.example/live/backup$it.ts" },
        played(outputs),
      )
    } finally { orchestrator.dispose() }
  }

  @Test fun aSearchAsksEveryPlayerTypeAtOnce() {
    val asked = java.util.concurrent.CountDownLatch(5)
    val transport = object : TwitchBackupTransport {
      override fun token(channel: String, playerType: String): Pair<String, String>? {
        asked.countDown()
        return if (asked.await(2, TimeUnit.SECONDS) && playerType == "thunderdome") "signature" to "{}" else null
      }
      override fun text(url: String): String? =
        if (url.contains("usher.ttvnw.net")) backupMaster else twitchWindow(200).replace("live", "backup")
      override fun cancel() {}
    }
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, Executors.newSingleThreadExecutor())
    try {
      orchestrator.process(source, master)
      val answer = orchestrator.process(media, twitchWindow(100, adFrom = 100))
      assertTrue(answer.playlist, answer.playlist.contains("backup200.ts"))
    } finally { orchestrator.dispose() }
  }

  @Test fun theFailClosedHoldStartsAfterItsWindow() {
    val held = parseMedia(PlaybackPlaylistFilter.rewrite(twitchWindow(101, adFrom = 104), "strip").playlist)
    assertTrue(held.segments.isEmpty())
    assertEquals(105L, held.mediaSequence)
  }

  /**
   * Follows [outputs] the way Media3 follows a live playlist and returns the segments it loads.
   * Media3 ignores a refresh that is not newer and loads the segment after the last one it
   * loaded. A window that starts past that segment throws BehindLiveWindowException, which
   * reloads the stream to a black picture; an empty one that starts before it crashes
   * HlsChunkSource.
   */
  private fun played(outputs: List<String>): List<String> {
    val loaded = mutableListOf<String>()
    var snapshot: HlsMediaPlaylist? = null
    var next: Long? = null
    for (output in outputs) {
      val playlist = parseMedia(output)
      if (snapshot != null && !playlist.isNewerThan(snapshot)) continue
      snapshot = playlist
      val wanted = next ?: playlist.mediaSequence
      assertTrue("a player at $wanted is behind the window:\n$output", playlist.mediaSequence <= wanted)
      assertTrue(
        "an empty window before $wanted crashes Media3:\n$output",
        playlist.segments.isNotEmpty() || playlist.mediaSequence == wanted,
      )
      playlist.segments.drop((wanted - playlist.mediaSequence).toInt()).forEach { loaded += it.url }
      next = maxOf(wanted, playlist.mediaSequence + playlist.segments.size)
    }
    return loaded
  }

  private fun twitchWindow(start: Long, adFrom: Long = Long.MAX_VALUE) = buildString {
    append("#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:$start\n")
    for (sequence in start until start + 4) {
      if (sequence >= adFrom) append("#EXTINF:2.000,Amazon|ad\nad$sequence.ts\n")
      else append("#EXTINF:2.000,live\nlive$sequence.ts\n")
    }
  }.trimEnd()

  @Test fun markerDropoutDoesNotReleasePreviouslyBlockedMedia() {
    val transport = FakeTransport(null, null)
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor())
    val marked = """
      #EXTM3U
      #EXT-X-TARGETDURATION:2
      #EXT-X-MEDIA-SEQUENCE:100
      #EXT-X-DATERANGE:ID="break-1",CLASS="twitch-stitched-ad",DURATION=30
      #EXTINF:2.0,live
      segment100.ts
      #EXTINF:2.0,live
      segment101.ts
    """.trimIndent()
    val overlap = """
      #EXTM3U
      #EXT-X-TARGETDURATION:2
      #EXT-X-MEDIA-SEQUENCE:101
      #EXTINF:2.0,live
      segment101.ts
      #EXTINF:2.0,live
      segment102.ts
    """.trimIndent()
    val recovered = """
      #EXTM3U
      #EXT-X-TARGETDURATION:2
      #EXT-X-MEDIA-SEQUENCE:102
      #EXTINF:2.0,live
      segment102.ts
      #EXTINF:2.0,live
      segment103.ts
    """.trimIndent()
    try {
      orchestrator.process(source, master)
      assertFalse(orchestrator.process(media, marked).playlist.contains("#EXTINF"))
      val held = orchestrator.process(media, overlap)
      assertTrue(held.adsDetected)
      assertFalse(held.playlist.contains("#EXTINF"))
      val live = orchestrator.process(media, recovered)
      assertFalse(live.adsDetected)
      assertEquals(recovered.replace("SEQUENCE:102\n#EXTINF:2.0,live\nsegment102.ts", "SEQUENCE:103"), live.playlist)
    } finally {
      orchestrator.dispose()
    }
  }

  @Test fun markerDropoutDoesNotReleaseBlockedPrefetchMedia() {
    val orchestrator = TwitchBackupOrchestrator(source, null, FakeTransport(null, null), InlineExecutor())
    try {
      orchestrator.process(source, master)
      orchestrator.process(media, ad + "\n#EXT-X-TWITCH-PREFETCH:blocked-prefetch.ts")
      val overlap = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:1\n#EXT-X-TWITCH-PREFETCH:blocked-prefetch.ts"
      val held = orchestrator.process(media, overlap)
      assertTrue(held.adsDetected)
      assertFalse(held.playlist.contains("blocked-prefetch.ts"))
    } finally {
      orchestrator.dispose()
    }
  }

  @Test fun backupCannotReplayMediaFromTheBlockedAdWindow() {
    val marked = ad.replace("commercial.ts", "https://origin.example/live/blocked.ts")
    val taintedBackup = clean.replace("live100.ts", "https://origin.example/live/blocked.ts")
    val orchestrator = TwitchBackupOrchestrator(
      source, null, FakeTransport(backupMaster, taintedBackup), InlineExecutor(),
    )
    try {
      orchestrator.process(source, master)
      orchestrator.process(media, marked)
      val held = orchestrator.process(media, marked)
      assertTrue(held.adsDetected)
      assertFalse(held.playlist.contains("#EXTINF"))
      assertFalse(held.playlist.contains("blocked.ts"))
    } finally {
      orchestrator.dispose()
    }
  }

  @Test fun backupCannotReplayAnEarlierWindowFromTheSameAdBreak() {
    val firstWindow = ad.replace("commercial.ts", "https://origin.example/live/first-ad.ts")
    val nextWindow = ad.replace("commercial.ts", "https://origin.example/live/next-ad.ts")
    val transport = FakeTransport(backupMaster, ad)
    var time = 1_000L
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time })
    try {
      orchestrator.process(source, master)
      orchestrator.process(media, firstWindow)
      transport.backupPlaylist = clean.replace("live100.ts", "https://origin.example/live/first-ad.ts")
      time += 2_001
      orchestrator.process(media, nextWindow)
      val held = orchestrator.process(media, nextWindow)
      assertFalse(held.playlist.contains("first-ad.ts"))
      assertFalse(held.playlist.contains("#EXTINF"))
    } finally {
      orchestrator.dispose()
    }
  }

  @Test fun cleanAudioRenditionCannotClearBlockedVideoMedia() {
    var time = 1_000L
    val orchestrator = TwitchBackupOrchestrator(source, null, FakeTransport(null, null), InlineExecutor(), { time })
    val audio = "https://origin.example/live/audio.m3u8"
    val marked = ad.replace("commercial.ts", "https://origin.example/live/blocked-video.ts")
    try {
      orchestrator.process(source, master + "\n#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS=\"mp4a.40.2\"\n$audio")
      orchestrator.process(media, marked)
      orchestrator.process(audio, clean)
      time += 20_001
      orchestrator.process(audio, clean)
      val held = orchestrator.process(media, marked.replace("#EXT-X-DATERANGE:CLASS=\"twitch-stitched-ad\"\n", ""))
      assertTrue(held.adsDetected)
      assertFalse(held.playlist.contains("blocked-video.ts"))
    } finally {
      orchestrator.dispose()
    }
  }

  @Test fun backupRefreshCannotReplayBlockedMediaWhileOriginalRecoverySettles() {
    val marked = ad.replace("commercial.ts", "https://origin.example/live/blocked.ts")
    val transport = FakeTransport(backupMaster, clean)
    var time = 1_000L
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time })
    try {
      orchestrator.process(source, master)
      orchestrator.process(media, clean)
      orchestrator.process(media, marked)
      transport.backupPlaylist = clean.replace("SEQUENCE:100", "SEQUENCE:101")
        .replace("live100.ts", "https://origin.example/live/blocked.ts")
      time += 3_000
      orchestrator.process(media, clean)
      val output = orchestrator.process(media, clean)
      assertFalse(output.playlist.contains("blocked.ts"))
      assertFalse(output.playlist.contains("#EXTINF"))
    } finally {
      orchestrator.dispose()
    }
  }

  @Test fun backupStaysUntilTwoCleanPollsAcrossTwentySeconds() {
    val transport = FakeTransport(backupMaster, clean)
    var time = 1_000L
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time })
    orchestrator.process(source, master)
    orchestrator.process(media, clean)
    orchestrator.process(media, ad)
    time += 3_000
    assertTrue(orchestrator.process(media, clean).playlist.contains("https://backup.example"))
    time += 20_001
    val recovered = parseMedia(orchestrator.process(media, clean).playlist)
    assertEquals(104L, recovered.mediaSequence)
    assertEquals(2, recovered.discontinuitySequence)
    assertEquals(2, recovered.segments.size)
    orchestrator.dispose()
  }

  @Test fun unsafeRefreshInvalidatesBackup() {
    val transport = FakeTransport(backupMaster, clean)
    var time = 1_000L
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time })
    orchestrator.process(source, master)
    orchestrator.process(media, clean)
    orchestrator.process(media, ad)
    transport.backupPlaylist = ad
    time += 3_000
    orchestrator.process(media, ad)
    val held = orchestrator.process(media, ad)
    assertFalse(held.playlist.contains("https://backup.example"))
    assertFalse(held.playlist.contains("commercial.ts"))
    orchestrator.dispose()
  }

  @Test fun cleanRecoveryAfterBackupFailureStillRebasesSequence() {
    val transport = FakeTransport(backupMaster, clean)
    var time = 1_000L
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), { time })
    orchestrator.process(source, master)
    orchestrator.process(media, clean)
    orchestrator.process(media, ad)
    transport.backupPlaylist = ad
    time += 3_000
    orchestrator.process(media, ad)
    val held = orchestrator.process(media, clean)
    assertFalse(held.playlist.contains("live100.ts"))
    time += 20_001
    val recoveredText = orchestrator.process(media, clean).playlist
    played(listOf(held.playlist, recoveredText))
    val recovered = parseMedia(recoveredText)
    assertEquals(parseMedia(held.playlist).mediaSequence, recovered.mediaSequence)
    assertEquals(2, recovered.discontinuitySequence)
    orchestrator.dispose()
  }

  @Test fun ranksMatchingRenditionAndResolvesMediaAttributes() {
    val parsed = TwitchBackupPlaylist.renditions(backupMaster, "https://backup.example/master.m3u8")
    assertEquals("1280x720", parsed.single().resolution)
    assertEquals("avc1.4d401f,mp4a.40.2", parsed.single().codecs)
    val lower = parsed.single().copy(url = "https://backup.example/360.m3u8", resolution = "640x360")
    assertEquals(parsed.single(), TwitchBackupPlaylist.ranked(listOf(lower) + parsed, parsed.single()).first())
    assertTrue(TwitchBackupPlaylist.ranked(listOf(lower.copy(codecs = "hev1.1.6.L120")), parsed.single()).isEmpty())
    val absolute = TwitchBackupPlaylist.absoluteMedia(
      "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:2.0,\nsegment.ts",
      backupMedia,
    )!!
    assertTrue(absolute.contains("URI=\"https://backup.example/live/key.bin\""))
    assertTrue(absolute.contains("https://backup.example/live/segment.ts"))
  }

  @Test fun removesEmbedDomainsFromToken() {
    val token = TwitchBackupHttp.sanitizeToken("""{"parent_domains":["twitch.tv"],"parent_referrer_domains":["x"],"foo":"bar"}""")!!
    assertFalse(token.contains("parent_domains"))
    assertFalse(token.contains("parent_referrer_domains"))
    assertTrue(token.contains("foo"))
  }

  @Test fun disposalCancelsQueuedSearch() {
    val transport = FakeTransport(backupMaster, clean)
    val executor = QueuedExecutor()
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, executor, fetches = InlineExecutor())
    orchestrator.process(source, master)
    orchestrator.process(media, clean)
    val pending = executor.queued.single()
    val tokensBefore = transport.tokenCalls
    orchestrator.dispose()
    pending.run()
    assertTrue(transport.cancelled)
    assertEquals(tokensBefore, transport.tokenCalls)
  }

  @Test fun aPrerollSearchUsesTheMastersFetchedWhenThePlayerStarted() {
    val transport = FakeTransport(backupMaster, twitchWindow(200).replace("live", "backup"))
    val orchestrator = TwitchBackupOrchestrator(source, null, transport, InlineExecutor(), fetches = InlineExecutor())
    try {
      val started = transport.tokenCalls
      orchestrator.process(source, master)
      val answer = orchestrator.process(media, twitchWindow(100, adFrom = 100)).playlist
      assertTrue(answer, answer.contains("backup200.ts"))
      assertEquals(5, started)
      assertEquals(started, transport.tokenCalls)
    } finally { orchestrator.dispose() }
  }

  private class FakeTransport(
    private val backupMaster: String?,
    var backupPlaylist: String?,
  ) : TwitchBackupTransport {
    var channel = ""
    var requestedMasterUrl = ""
    var cancelled = false
    var tokenCalls = 0
    override fun token(channel: String, playerType: String): Pair<String, String>? {
      tokenCalls++
      this.channel = channel
      return if (backupMaster == null) null else "signature" to "{}"
    }
    override fun text(url: String): String? {
      return if (url.contains("usher.ttvnw.net")) {
        requestedMasterUrl = url
        backupMaster
      } else if (url == "https://backup.example/live/720p.m3u8") backupPlaylist else null
    }
    override fun cancel() { cancelled = true }
  }

  private fun parseMedia(text: String): HlsMediaPlaylist {
    val input = ByteArrayInputStream(text.toByteArray(Charsets.UTF_8))
    return HlsPlaylistParser().parse(Uri.parse(media), input) as HlsMediaPlaylist
  }

  private class InlineExecutor : AbstractExecutorService() {
    private var stopped = false
    override fun execute(command: Runnable) { if (!stopped) command.run() }
    override fun shutdown() { stopped = true }
    override fun shutdownNow(): MutableList<Runnable> { stopped = true; return mutableListOf() }
    override fun isShutdown() = stopped
    override fun isTerminated() = stopped
    override fun awaitTermination(timeout: Long, unit: TimeUnit) = stopped
  }

  private class QueuedExecutor : AbstractExecutorService() {
    val queued = mutableListOf<Runnable>()
    private var stopped = false
    override fun execute(command: Runnable) { if (!stopped) queued.add(command) }
    override fun shutdown() { stopped = true }
    override fun shutdownNow(): MutableList<Runnable> { stopped = true; return queued.toMutableList() }
    override fun isShutdown() = stopped
    override fun isTerminated() = stopped
    override fun awaitTermination(timeout: Long, unit: TimeUnit) = stopped
  }
}
