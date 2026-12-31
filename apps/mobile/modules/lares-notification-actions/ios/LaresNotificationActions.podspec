Pod::Spec.new do |s|
  s.name           = 'LaresNotificationActions'
  s.version        = '0.1.0'
  s.summary        = 'Keeps the app running while a notification button is handled'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoNotifications'
  s.dependency 'React-RCTAppDelegate'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
