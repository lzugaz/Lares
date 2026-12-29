package com.lares.videoshrink

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.UUID

/** A video already this small is sent as it is. */
private const val SMALL_ENOUGH_BYTES = 16L * 1024 * 1024
private const val SHORT_SIDE = 720
/** About 30 MB for two minutes. */
private const val VIDEO_BITRATE = 2_000_000

class LaresVideoShrinkModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LaresVideoShrink")

    // Transformer is used from one thread that has a looper.
    AsyncFunction("shrink") { uri: String, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) promise.resolve(null) else shrink(context, Uri.parse(uri), promise)
    }.runOnQueue(Queues.MAIN)
  }
}

private fun sizeOf(context: Context, uri: Uri): Long =
  context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L

private fun shortSideOf(context: Context, uri: Uri): Int {
  val retriever = MediaMetadataRetriever()
  return try {
    retriever.setDataSource(context, uri)
    val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
    val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
    minOf(width?.toIntOrNull() ?: 0, height?.toIntOrNull() ?: 0)
  } finally {
    retriever.release()
  }
}

@OptIn(UnstableApi::class)
private fun shrink(context: Context, uri: Uri, promise: Promise) {
  try {
    val size = sizeOf(context, uri)
    if (size in 0..SMALL_ENOUGH_BYTES) return promise.resolve(null)
    val output = File(context.cacheDir, "lares-video-${UUID.randomUUID()}.mp4")
    val encoder = DefaultEncoderFactory.Builder(context)
      .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(VIDEO_BITRATE).build())
      .build()
    val transformer = Transformer.Builder(context)
      .setVideoMimeType(MimeTypes.VIDEO_H264)
      .setAudioMimeType(MimeTypes.AUDIO_AAC)
      .setEncoderFactory(encoder)
      .addListener(object : Transformer.Listener {
        override fun onCompleted(composition: Composition, exportResult: ExportResult) {
          promise.resolve(Uri.fromFile(output).toString())
        }

        override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
          output.delete()
          promise.reject("ERR_VIDEO_SHRINK", "The video could not be made smaller.", exportException)
        }
      })
      .build()
    val scale = if (shortSideOf(context, uri) > SHORT_SIDE) {
      listOf(Presentation.createForShortSide(SHORT_SIDE))
    } else {
      emptyList()
    }
    val item = EditedMediaItem.Builder(MediaItem.fromUri(uri))
      .setEffects(Effects(emptyList(), scale))
      .build()
    val composition = Composition.Builder(EditedMediaItemSequence.Builder(item).build())
      // Phones record HDR, which H.264 cannot carry.
      .setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL)
      .build()
    transformer.start(composition, output.absolutePath)
  } catch (error: Exception) {
    promise.reject("ERR_VIDEO_SHRINK", "The video could not be made smaller.", error)
  }
}
