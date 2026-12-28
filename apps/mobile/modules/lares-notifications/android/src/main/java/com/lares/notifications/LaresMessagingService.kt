package com.lares.notifications

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

class LaresMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    val data = runCatching { JSONObject(message.data["body"] ?: "{}") }.getOrNull() ?: JSONObject()
    if (!SenderPush.present(this, data)) super.onMessageReceived(message)
  }
}
