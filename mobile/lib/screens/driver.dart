import 'dart:async';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import '../services/api.dart';
import '../services/offline_queue.dart';

/// Driver mode: active trip, background GPS (queued offline), silent panic with a 10-second cancel window and PIN
/// (the duress PIN looks like a cancel but raises a silent duress alert), and control-room messages that need acknowledging.
class DriverScreen extends StatefulWidget {
  const DriverScreen({super.key, required this.api, required this.session, required this.onSignOut});
  final Api api;
  final Session session;
  final VoidCallback onSignOut;
  @override
  State<DriverScreen> createState() => _DriverScreenState();
}

class _DriverScreenState extends State<DriverScreen> {
  late final FixQueue queue = FixQueue(widget.api);
  Map<String, dynamic>? trip;
  List<dynamic> alerts = [], messages = [];
  StreamSubscription<Position>? gps;
  Timer? tick;
  int queued = 0, countdown = 0;
  Timer? panicTimer;
  String? status;

  @override
  void initState() {
    super.initState();
    refresh();
    startGps();
    tick = Timer.periodic(const Duration(seconds: 15), (_) async { await queue.flush(); queued = await queue.pending(); await refresh(); });
  }

  @override
  void dispose() { gps?.cancel(); tick?.cancel(); panicTimer?.cancel(); super.dispose(); }

  Future<void> refresh() async {
    try {
      final me = await widget.api.get('/api/mobile/me');
      final m = await widget.api.get('/api/driver/messages');
      if (!mounted) return;
      setState(() { trip = me['activeTrip'] as Map<String, dynamic>?; alerts = (m['alerts'] as List?) ?? []; messages = (m['messages'] as List?) ?? []; });
    } catch (_) {/* offline: keep last state */}
  }

  Future<void> startGps() async {
    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
    if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) { setState(() => status = 'Location permission is off. Tracking will not work.'); return; }
    // Background updates need the platform settings in mobile/README.md (Android foreground service, iOS background location).
    gps = Geolocator.getPositionStream(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, distanceFilter: 25)).listen((p) async {
      await queue.add(p.latitude, p.longitude, speedKph: p.speed * 3.6, heading: p.heading);
      queued = await queue.pending();
      if (mounted) setState(() {});
    });
  }

  void pressPanic() {
    setState(() => countdown = 10);
    panicTimer = Timer.periodic(const Duration(seconds: 1), (t) async {
      if (countdown <= 1) { t.cancel(); setState(() => countdown = 0); await sendPanic(); } else { setState(() => countdown--); }
    });
  }

  Future<void> sendPanic() async {
    Position? p;
    try { p = await Geolocator.getCurrentPosition().timeout(const Duration(seconds: 5)); } catch (_) {}
    try { await widget.api.post('/api/driver/panic', {'lat': p?.latitude, 'lon': p?.longitude}); setState(() => status = 'Alert sent silently. Control room is checking.'); }
    catch (e) { setState(() => status = 'Could not send. Call 112. ($e)'); }
  }

  Future<void> cancelWithPin() async {
    panicTimer?.cancel();
    final pin = await showDialog<String>(context: context, builder: (c) {
      final ctl = TextEditingController();
      return AlertDialog(title: const Text('Enter PIN to cancel'), content: TextField(controller: ctl, keyboardType: TextInputType.number, obscureText: true, maxLength: 6),
          actions: [TextButton(onPressed: () => Navigator.pop(c, ctl.text), child: const Text('Cancel alarm'))]);
    });
    setState(() => countdown = 0);
    if (pin == null || pin.isEmpty) return;
    try { final r = await widget.api.post('/api/driver/cancel', {'pin': pin}); setState(() => status = (r['message'] ?? 'Alarm cancelled').toString()); }
    catch (e) { setState(() => status = e.toString()); }
  }

  Future<void> ack(String id) async { await widget.api.post('/api/driver/messages', {'ack': id}); await refresh(); }

  @override
  Widget build(BuildContext context) {
    final t = trip;
    return Scaffold(
      appBar: AppBar(title: Text(t == null ? 'No active trip' : '${t['code']}'), actions: [IconButton(onPressed: widget.onSignOut, icon: const Icon(Icons.logout))]),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        for (final a in alerts)
          Card(color: const Color(0xFFE5484D), child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('${a['body']}', style: const TextStyle(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            FilledButton(style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: const Color(0xFFE5484D)), onPressed: () => ack('${a['id']}'), child: const Text('Acknowledge')),
          ]))),
        Card(child: ListTile(title: Text(t == null ? 'Waiting for a trip' : 'Status: ${t['status']}'), subtitle: Text('GPS fixes waiting to send: $queued'))),
        if (status != null) Padding(padding: const EdgeInsets.all(8), child: Text(status!)),
        const SizedBox(height: 12),
        if (t != null && t['status'] == 'departed')
          countdown > 0
              ? Column(children: [Text('$countdown', style: const TextStyle(fontSize: 56, color: Color(0xFFE5484D))), OutlinedButton(onPressed: cancelWithPin, child: const Text('Cancel'))])
              : SizedBox(height: 120, child: FilledButton(style: FilledButton.styleFrom(backgroundColor: const Color(0xFFE5484D)), onLongPress: pressPanic, onPressed: () {}, child: const Text('Hold for emergency', style: TextStyle(fontSize: 20)))),
        const SizedBox(height: 16),
        const Text('Messages', style: TextStyle(fontWeight: FontWeight.w600)),
        for (final m in messages) ListTile(title: Text('${m['body']}'), subtitle: Text('${m['from'] ?? ''}')),
      ]),
    );
  }
}
