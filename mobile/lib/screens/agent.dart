import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../services/api.dart';

/// Boarding-agent mode: today's trips, the masked manifest, add a passenger (NIN optional) and scan ticket QR codes to board.
class AgentScreen extends StatefulWidget {
  const AgentScreen({super.key, required this.api, required this.session, required this.onSignOut});
  final Api api;
  final Session session;
  final VoidCallback onSignOut;
  @override
  State<AgentScreen> createState() => _AgentScreenState();
}

class _AgentScreenState extends State<AgentScreen> {
  List<dynamic> trips = [];
  String? error;
  int tab = 0;

  @override
  void initState() { super.initState(); load(); }

  Future<void> load() async {
    try { final j = await widget.api.get('/api/mobile/agent/trips'); setState(() => trips = j['trips'] as List); } catch (e) { setState(() => error = e.toString()); }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Boarding'), actions: [IconButton(onPressed: widget.onSignOut, icon: const Icon(Icons.logout))]),
      body: tab == 0
          ? RefreshIndicator(onRefresh: load, child: ListView(children: [
              if (error != null) Padding(padding: const EdgeInsets.all(16), child: Text(error!)),
              for (final t in trips)
                ListTile(title: Text('${t['code']} · ${t['origin']} → ${t['destination']}'), subtitle: Text('${t['plate']} · ${t['passengers']}/${t['seats']} · ${t['status']}'),
                    onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => TripScreen(api: widget.api, tripId: '${t['id']}')))),
            ]))
          : ScanTab(api: widget.api),
      bottomNavigationBar: NavigationBar(selectedIndex: tab, onDestinationSelected: (i) => setState(() => tab = i), destinations: const [
        NavigationDestination(icon: Icon(Icons.list), label: 'Trips'),
        NavigationDestination(icon: Icon(Icons.qr_code_scanner), label: 'Scan'),
      ]),
    );
  }
}

class TripScreen extends StatefulWidget {
  const TripScreen({super.key, required this.api, required this.tripId});
  final Api api;
  final String tripId;
  @override
  State<TripScreen> createState() => _TripScreenState();
}

class _TripScreenState extends State<TripScreen> {
  Map<String, dynamic>? data;
  @override
  void initState() { super.initState(); load(); }
  Future<void> load() async { final j = await widget.api.get('/api/mobile/agent/trips/${widget.tripId}/passengers'); setState(() => data = j); }

  Future<void> add() async {
    final f = {'seatNo': TextEditingController(), 'name': TextEditingController(), 'phone': TextEditingController(), 'nin': TextEditingController(), 'nokName': TextEditingController(), 'nokPhone': TextEditingController()};
    var consent = false;
    final ok = await showDialog<bool>(context: context, builder: (c) => StatefulBuilder(builder: (c, set) => AlertDialog(
      title: const Text('Add passenger'),
      content: SingleChildScrollView(child: Column(children: [
        for (final e in f.entries) TextField(controller: e.value, decoration: InputDecoration(labelText: e.key == 'nin' ? 'NIN (optional)' : e.key)),
        CheckboxListTile(value: consent, onChanged: (v) => set(() => consent = v ?? false), title: const Text('Passenger agreed to the privacy notice')),
      ])),
      actions: [TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('Add'))],
    )));
    if (ok != true) return;
    try {
      final r = await widget.api.post('/api/mobile/agent/trips/${widget.tripId}/passengers', {for (final e in f.entries) e.key: e.value.text, 'consent': consent});
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${r['ok'] ?? 'Added'}')));
    } on ApiError catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
    await load();
  }

  @override
  Widget build(BuildContext context) {
    final d = data;
    return Scaffold(
      appBar: AppBar(title: Text(d == null ? 'Trip' : '${d['trip']['code']}')),
      floatingActionButton: d != null && d['trip']['open'] == true ? FloatingActionButton(onPressed: add, child: const Icon(Icons.person_add)) : null,
      body: d == null ? const Center(child: CircularProgressIndicator()) : ListView(children: [
        for (final p in d['passengers'] as List)
          ListTile(leading: CircleAvatar(child: Text('${p['seatNo']}')), title: Text('${p['name']}'), subtitle: Text('L${p['level']} · ${(p['checks'] as List).join(', ')}${p['ninMasked'] != null ? ' · NIN ${p['ninMasked']}' : ''}'), trailing: Text('${p['boarding']}')),
      ]),
    );
  }
}

class ScanTab extends StatefulWidget {
  const ScanTab({super.key, required this.api, this.mode = 'board'});
  final Api api;
  final String mode;
  @override
  State<ScanTab> createState() => _ScanTabState();
}

class _ScanTabState extends State<ScanTab> {
  String? last, result;
  Future<void> onCode(String raw) async {
    if (raw == last) return;
    last = raw;
    try { final r = await widget.api.post('/api/mobile/scan', {'raw': raw, 'mode': widget.mode}); setState(() => result = '${r['ok']}'); }
    on ApiError catch (e) { setState(() => result = e.message); }
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      Expanded(child: MobileScanner(onDetect: (c) { final v = c.barcodes.firstOrNull?.rawValue; if (v != null) onCode(v); })),
      if (result != null) Padding(padding: const EdgeInsets.all(16), child: Text(result!, style: const TextStyle(fontSize: 16))),
    ]);
  }
}
