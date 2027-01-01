import ExpoModulesCore
import ExpoNotifications
import React
import React_RCTAppDelegate
import UIKit
import UserNotifications

/// The background time held for the button being handled.
private enum ActionTime {
  private static var task = UIBackgroundTaskIdentifier.invalid

  static func begin() {
    end()
    task = UIApplication.shared.beginBackgroundTask(withName: "LaresNotificationAction") { end() }
  }

  static func end() {
    guard task != .invalid else { return }
    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}

/// A button on a notification can start the app with no window, and under the scene life cycle
/// React Native only starts with one. This starts it, so the app's own code can act.
public class LaresNotificationActionsSubscriber: ExpoAppDelegateSubscriber, NotificationDelegate {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    NotificationCenterManager.shared.addDelegate(self)
    return true
  }

  public func didReceive(
    _ response: UNNotificationResponse, completionHandler: @escaping () -> Void
  ) -> Bool {
    let action = response.actionIdentifier
    // A tap and Review open the app, which starts React Native itself.
    guard action.hasPrefix("lares."), action != "lares.review" else { return false }
    ActionTime.begin()
    if let delegate = UIApplication.shared.delegate,
      let factory = Mirror(reflecting: delegate).children
        .first(where: { $0.label == "reactNativeFactory" })?.value as? RCTReactNativeFactory {
      factory.rootViewFactory.initializeReactHost(
        launchOptions: nil,
        bundleConfiguration: RCTBundleConfiguration.default(),
        devMenuConfiguration: RCTDevMenuConfiguration.default()
      )
    }
    // Not handled here: expo-notifications keeps the response and gives it to JavaScript.
    return false
  }
}

public class LaresNotificationActionsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LaresNotificationActions")

    Function("finish") {
      DispatchQueue.main.async { ActionTime.end() }
    }
  }
}
