import 'package:flutter/material.dart';
import 'services/api.dart';
import 'screens/login.dart';
import 'screens/driver.dart';
import 'screens/agent.dart';
import 'screens/passenger.dart';

/// Server URL: pass --dart-define=SC_BASE_URL=https://sc.example.ng at build time.
const baseUrl = String.fromEnvironment('SC_BASE_URL', defaultValue: 'http://10.0.2.2:3000');

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(SafeCorridorApp(api: Api(baseUrl)));
}

class SafeCorridorApp extends StatelessWidget {
  const SafeCorridorApp({super.key, required this.api});
  final Api api;

  @override
  Widget build(BuildContext context) {
    const night = Color(0xFF0B1426);
    return MaterialApp(
      title: 'Safe Corridor',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        brightness: Brightness.dark,
        scaffoldBackgroundColor: night,
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF1FA45B), brightness: Brightness.dark, surface: night),
        useMaterial3: true,
      ),
      home: Root(api: api),
    );
  }
}

/// Picks the mode from the signed-in account's roles: driver, boarding agent (park clerk) or passenger.
class Root extends StatefulWidget {
  const Root({super.key, required this.api});
  final Api api;
  @override
  State<Root> createState() => _RootState();
}

class _RootState extends State<Root> {
  Session? session;
  bool loading = true;

  @override
  void initState() {
    super.initState();
    widget.api.restore().then((s) => setState(() { session = s; loading = false; }));
  }

  @override
  Widget build(BuildContext context) {
    if (loading) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    final s = session;
    if (s == null) return LoginScreen(api: widget.api, onSignedIn: (s) => setState(() => session = s));
    void signOut() async { await widget.api.logout(); setState(() => session = null); }
    if (s.hasRole('driver')) return DriverScreen(api: widget.api, session: s, onSignOut: signOut);
    if (s.hasRole('park_clerk') || s.hasRole('owner_admin')) return AgentScreen(api: widget.api, session: s, onSignOut: signOut);
    return PassengerScreen(api: widget.api, session: s, onSignOut: signOut);
  }
}
