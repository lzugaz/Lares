import Intents
import UserNotifications

private let maxAvatarCharacters = 1400
/// A question's own buttons. iOS keeps categories by name, so each set of labels has one.
private let choiceCategoryPrefix = "lares.choices."
private let maxChoiceCategories = 20

final class NotificationService: UNNotificationServiceExtension {
  private var handler: ((UNNotificationContent) -> Void)?
  private let lock = NSLock()
  private var fallback: UNNotificationContent?

  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    handler = contentHandler
    fallback = request.content
    let data = request.content.userInfo["body"] as? [AnyHashable: Any] ?? request.content.userInfo
    guard let sender = data["sender"] as? [String: Any],
          let botId = sender["botId"] as? String,
          let name = sender["name"] as? String,
          !botId.isEmpty, !name.isEmpty else {
      deliver(request.content, data: data)
      return
    }
    let encoded = sender["avatar"] as? String ?? ""
    let image = encoded.count <= maxAvatarCharacters
      ? Data(base64Encoded: encoded).flatMap { $0.isEmpty ? nil : INImage(imageData: $0) }
      : nil
    let person = INPerson(
      personHandle: INPersonHandle(value: botId, type: .unknown),
      nameComponents: nil, displayName: name, image: image,
      contactIdentifier: nil, customIdentifier: botId
    )
    let intent = INSendMessageIntent(
      recipients: nil, outgoingMessageType: .outgoingMessageText,
      // The title says why it alerted ("… failed"), so it stays as the heading above the sender.
      content: request.content.body,
      speakableGroupName: request.content.title.isEmpty ? nil : INSpeakableString(spokenPhrase: request.content.title),
      conversationIdentifier: data["threadId"] as? String,
      serviceName: nil, sender: person, attachments: nil
    )
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    interaction.donate { [weak self] _ in
      guard let self else { return }
      self.deliver((try? request.content.updating(from: intent)) ?? request.content, data: data)
    }
  }

  /// Adds the question's choices as buttons; without them the notification keeps its Reply.
  private func deliver(_ content: UNNotificationContent, data: [AnyHashable: Any]) {
    let choices = data["choices"] as? [[String: Any]] ?? []
    let labels = choices.compactMap { $0["label"] as? String }
    guard !labels.isEmpty, labels.count == choices.count, labels.count <= 3,
          let copy = content.mutableCopy() as? UNMutableNotificationContent else {
      finish(content)
      return
    }
    // The same on every launch, unlike Swift's hash, so a set of labels keeps one name.
    let identifier = choiceCategoryPrefix
      + Data(labels.joined(separator: "\n").utf8).base64EncodedString()
    let actions = labels.enumerated().map { index, label in
      UNNotificationAction(
        identifier: "lares.choice.\(index)", title: label, options: [.authenticationRequired])
    }
    let category = UNNotificationCategory(
      identifier: identifier, actions: actions, intentIdentifiers: [], options: [])
    let center = UNUserNotificationCenter.current()
    center.getNotificationCategories { [weak self] existing in
      var categories = existing.filter { $0.identifier != identifier }
      let old = categories.filter { $0.identifier.hasPrefix(choiceCategoryPrefix) }
      if old.count >= maxChoiceCategories, let drop = old.first { categories.remove(drop) }
      categories.insert(category)
      center.setNotificationCategories(categories)
      // Reading them back waits until the new one is saved, before iOS looks for it.
      center.getNotificationCategories { _ in
        copy.categoryIdentifier = identifier
        self?.finish(copy)
      }
    }
  }

  override func serviceExtensionTimeWillExpire() {
    if let fallback { finish(fallback) }
  }

  private func finish(_ content: UNNotificationContent) {
    lock.lock()
    let completion = handler
    handler = nil
    lock.unlock()
    completion?(content)
  }
}
