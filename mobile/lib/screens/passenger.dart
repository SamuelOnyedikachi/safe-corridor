import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../services/api.dart';
import '../main.dart' show baseUrl;

/// Passenger mode: tickets matched by the account phone, the boarding QR, and a silent SOS while the trip is on the road.
class PassengerScreen extends StatefulWidget {
  const PassengerScreen({super.key, required this.api, required this.session, required this.onSignOut});
  final Api api;
  final Session session;
  final VoidCallback onSignOut;
  @override
  State<PassengerScreen> createState() => _PassengerScreenState();
}

class _PassengerScreenState extends State<PassengerScreen> {
  List<dynamic> tickets = [];
  @override
  void initState() { super.initState(); load(); }
  Future<void> load() async { final j = await widget.api.get('/api/mobile/passenger/tickets'); setState(() => tickets = j['tickets'] as List); }

  Future<void> sos(Map t) async {
    final sure = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: const Text('Send a silent alert?'), content: const Text('The control room will be alerted quietly. If you can, call 112.'),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('No')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Send'))]));
    if (sure != true) return;
    Position? p;
    try { p = await Geolocator.getCurrentPosition().timeout(const Duration(seconds: 5)); } catch (_) {}
    try {
      final r = await widget.api.post('/api/ticket/sos', {'pid': t['id'], 't': t['token'], 'lat': p?.latitude, 'lon': p?.longitude});
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Alert sent. Reference ${r['ref']}')));
    } on ApiError catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('My tickets'), actions: [IconButton(onPressed: widget.onSignOut, icon: const Icon(Icons.logout))]),
      body: RefreshIndicator(onRefresh: load, child: ListView(padding: const EdgeInsets.all(16), children: [
        if (tickets.isEmpty) const Padding(padding: EdgeInsets.all(24), child: Text('No tickets in the last two weeks.')),
        for (final t in tickets)
          Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(children: [
            Text('${t['trip']} · seat ${t['seat']}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600)),
            Text('${t['origin']} → ${t['destination']} · ${t['status']}'),
            const SizedBox(height: 12),
            Container(color: Colors.white, padding: const EdgeInsets.all(8), child: QrImageView(data: '$baseUrl/ticket/${t['id']}?t=${t['token']}', size: 180)),
            if (t['status'] == 'departed') Padding(padding: const EdgeInsets.only(top: 12), child: FilledButton(style: FilledButton.styleFrom(backgroundColor: const Color(0xFFE5484D)), onPressed: () => sos(t as Map), child: const Text('SOS'))),
          ]))),
      ])),
    );
  }
}
