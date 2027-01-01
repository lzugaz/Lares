package com.lares.notifications

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import org.json.JSONObject

private const val EXTRA_DATA = "data"
private const val EXTRA_ACTION = "actionId"
private const val EXTRA_TEXT = "text"
private const val EXTRA_THREAD = "threadId"

internal data class ActionButton(val id: String, val label: String? = null, val typed: Boolean = false)

/**
 * The buttons on a message push. The server picks the set; the app's own code does the work
 * (see notification-action.ts), with the same action ids.
 */
internal object NotificationActions {
  /** Decides the buttons without Android calls, so the policy stays unit-testable. */
  fun buttons(data: JSONObject): List<ActionButton> {
    val reply = ActionButton("lares.reply", typed = true)
    return when (data.optString("category")) {
      "lares.message" -> listOf(reply, ActionButton("lares.read"))
      "lares.question" -> {
        val choices = data.optJSONArray("choices")
        if (choices == null || choices.length() !in 1..3) listOf(reply)
        else (0 until choices.length()).map {
          ActionButton("lares.choice.$it", choices.optJSONObject(it)?.optString("label"))
        }
      }
      "lares.approval" -> listOf(ActionButton("lares.allow"), ActionButton("lares.deny"))
      "lares.review" -> listOf(ActionButton("lares.review"))
      else -> emptyList()
    }
  }

  fun add(context: Context, builder: Notification.Builder, data: JSONObject, threadId: String, open: PendingIntent) {
    for (button in buttons(data)) {
      val label = button.label ?: context.getString(
        when (button.id) {
          "lares.reply" -> R.string.lares_action_reply
          "lares.read" -> R.string.lares_action_read
          "lares.allow" -> R.string.lares_action_allow
          "lares.deny" -> R.string.lares_action_deny
          else -> R.string.lares_action_review
        },
      )
      // Review opens the chat; nothing is decided from the notification.
      val intent = if (button.id == "lares.review") open else broadcast(context, button, data, threadId)
      val action = Notification.Action.Builder(null, label, intent)
      if (button.typed) action.addRemoteInput(RemoteInput.Builder(EXTRA_TEXT).setLabel(label).build())
      // They act as the person, so a locked phone asks to be unlocked first.
      if (Build.VERSION.SDK_INT >= 31) action.setAuthenticationRequired(button.id != "lares.review")
      builder.addAction(action.build())
    }
  }

  private fun broadcast(context: Context, button: ActionButton, data: JSONObject, threadId: String): PendingIntent {
    // The data URI keeps each notification's buttons apart from another's.
    val intent = Intent(context, NotificationActionReceiver::class.java)
      .setData(Uri.parse("lares-action://${Uri.encode(data.optString("deliveryId"))}/${button.id}"))
      .putExtra(EXTRA_ACTION, button.id)
      .putExtra(EXTRA_DATA, data.toString())
      .putExtra(EXTRA_THREAD, threadId)
    // A typed reply is written into the intent by the system, which needs it mutable.
    val mutability = if (button.typed) {
      if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
    } else {
      PendingIntent.FLAG_IMMUTABLE
    }
    return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or mutability)
  }
}

class NotificationActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val actionId = intent.getStringExtra(EXTRA_ACTION) ?: return
    val data = intent.getStringExtra(EXTRA_DATA) ?: return
    val threadId = intent.getStringExtra(EXTRA_THREAD) ?: return
    val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(EXTRA_TEXT)?.toString()
    val service = Intent(context, NotificationActionService::class.java)
      .putExtra(EXTRA_ACTION, actionId)
      .putExtra(EXTRA_DATA, data)
      .apply { text?.let { putExtra(EXTRA_TEXT, it) } }
    val manager = context.getSystemService(NotificationManager::class.java)
    val id = SenderPush.notificationId(threadId)
    runCatching {
      context.startService(service)
      HeadlessJsTaskService.acquireWakeLockNow(context)
    }
      .onSuccess { manager.cancel(id) }
      .onFailure {
        Log.w("LaresSenderPush", "Could not run a notification button", it)
        notSent(context, manager, id, JSONObject(data), threadId, text)
      }
  }

  private fun notSent(
    context: Context,
    manager: NotificationManager,
    id: Int,
    data: JSONObject,
    threadId: String,
    text: String?,
  ) {
    createLaresChannels(context)
    val status = context.getString(R.string.lares_action_not_sent)
    val body = if (text.isNullOrBlank()) status else "$status\n$text"
    @Suppress("DEPRECATION")
    val builder = (if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, Channels.MESSAGES) else Notification.Builder(context))
      .setSmallIcon(R.drawable.ic_lares_notification)
      .setContentTitle(data.optString("notificationTitle"))
      .setContentText(body)
      .setStyle(Notification.BigTextStyle().bigText(body))
      .setContentIntent(SenderPush.openThread(context, data, data.optString("botId"), threadId))
      .setAutoCancel(true)
    manager.notify(id, builder.build())
  }
}

/** Runs the app's JavaScript for one button, with or without the app on screen. */
class NotificationActionService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val extras = intent?.extras ?: return null
    return HeadlessJsTaskConfig("LaresNotificationAction", Arguments.fromBundle(extras), 30_000, true)
  }
}
