import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                // Comme la web app installée : la page commence sous l'heure et descend jusqu'en bas.
                .ignoresSafeArea(edges: [.bottom, .horizontal])
                .background(Color(red: 19 / 255, green: 19 / 255, blue: 19 / 255).ignoresSafeArea())
                .preferredColorScheme(.dark)
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
