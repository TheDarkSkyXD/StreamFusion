package expo.modules.streamfusionnativecontracts

import android.net.Uri
import android.os.Looper
import androidx.media3.common.C
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.exoplayer.hls.DefaultHlsDataSourceFactory
import androidx.media3.exoplayer.hls.playlist.DefaultHlsPlaylistParserFactory
import androidx.media3.exoplayer.hls.playlist.DefaultHlsPlaylistTracker
import androidx.media3.exoplayer.hls.playlist.HlsMediaPlaylist
import androidx.media3.exoplayer.source.MediaSourceEventListener
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import java.io.IOException
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Runs held ad playlists through Media3's real playlist tracker, which is what the player uses. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
@androidx.annotation.OptIn(markerClass = [androidx.media3.common.util.UnstableApi::class])
class HeldPlaylistTrackerTest {
  private val media = Uri.parse("https://origin.example/live/720p.m3u8")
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
    #EXT-X-MEDIA-SEQUENCE:101
    #EXT-X-DATERANGE:CLASS="twitch-stitched-ad"
    #EXTINF:2.0,
    commercial101.ts
    #EXTINF:2.0,
    commercial102.ts
  """.trimIndent()

  @Test fun heldAdPlaylistKeepsTheTrackerRefreshing() {
    val held = PlaybackPlaylistFilter.rewrite(ad, "strip").playlist
    val snapshot = refreshAfterClean(held)
    assertEquals(101L, snapshot.mediaSequence)
    assertTrue(snapshot.segments.isEmpty())
  }

  @Test fun heldAdPlaylistWithoutADiscontinuitySequenceStopsTheTracker() {
    val tagless = PlaybackPlaylistFilter.rewrite(ad, "strip").playlist
      .lines().filterNot { it.startsWith("#EXT-X-DISCONTINUITY-SEQUENCE") }.joinToString("\n")
    try {
      refreshAfterClean(tagless)
      fail("Media3 accepted an empty overlapping refresh without a discontinuity sequence.")
    } catch (expected: IOException) {
      assertTrue(expected.toString(), expected.cause is IndexOutOfBoundsException)
    }
  }

  private fun refreshAfterClean(second: String): HlsMediaPlaylist {
    var served = clean
    var primary: HlsMediaPlaylist? = null
    val tracker = DefaultHlsPlaylistTracker(
      DefaultHlsDataSourceFactory { PlaylistSource { served } },
      DefaultLoadErrorHandlingPolicy(),
      DefaultHlsPlaylistParserFactory(),
    )
    tracker.start(media, MediaSourceEventListener.EventDispatcher()) { primary = it }
    try {
      val first = await(tracker) { primary?.takeIf { it.mediaSequence == 100L } }
      assertEquals(2, first.segments.size)
      served = second
      shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(4))
      tracker.refreshPlaylist(tracker.multivariantPlaylist!!.mediaPlaylistUrls[0])
      return await(tracker) { primary?.takeIf { it.mediaSequence == 101L } }
    } finally {
      tracker.stop()
    }
  }

  private fun await(
    tracker: DefaultHlsPlaylistTracker,
    ready: () -> HlsMediaPlaylist?,
  ): HlsMediaPlaylist {
    repeat(200) {
      shadowOf(Looper.getMainLooper()).idle()
      tracker.maybeThrowPrimaryPlaylistRefreshError()
      ready()?.let { return it }
      Thread.sleep(10)
    }
    fail("The tracker never published the expected playlist.")
    error("unreachable")
  }

  private class PlaylistSource(private val body: () -> String) : BaseDataSource(true) {
    private var bytes = ByteArray(0)
    private var position = 0
    private var uri: Uri? = null

    override fun open(dataSpec: DataSpec): Long {
      transferInitializing(dataSpec)
      uri = dataSpec.uri
      bytes = body().toByteArray()
      position = 0
      transferStarted(dataSpec)
      return bytes.size.toLong()
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
      if (position == bytes.size) return C.RESULT_END_OF_INPUT
      val count = minOf(length, bytes.size - position)
      bytes.copyInto(buffer, offset, position, position + count)
      position += count
      bytesTransferred(count)
      return count
    }

    override fun getUri(): Uri? = uri

    override fun close() {
      if (uri != null) transferEnded()
      uri = null
    }
  }
}
