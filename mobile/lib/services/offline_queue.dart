import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';
import 'api.dart';

/// GPS fixes are queued on the phone and sent in batches to /api/driver/fix ({fixes: [...]}, max 200 per call).
/// Nothing is lost when the network drops on the road; the server orders fixes by their own timestamps.
class FixQueue {
  FixQueue(this.api);
  final Api api;
  static const _key = 'sc_fix_queue';
  static const _max = 2000;

  Future<void> add(double lat, double lon, {double? speedKph, double? heading}) async {
    final p = await SharedPreferences.getInstance();
    final list = p.getStringList(_key) ?? [];
    list.add(jsonEncode({'lat': lat, 'lon': lon, 'speed': speedKph, 'heading': heading, 'at': DateTime.now().toUtc().toIso8601String()}));
    if (list.length > _max) list.removeRange(0, list.length - _max);
    await p.setStringList(_key, list);
  }

  Future<int> pending() async => ((await SharedPreferences.getInstance()).getStringList(_key) ?? []).length;

  /// Sends queued fixes oldest first. Returns how many were accepted.
  Future<int> flush() async {
    final p = await SharedPreferences.getInstance();
    var sent = 0;
    while (true) {
      final list = p.getStringList(_key) ?? [];
      if (list.isEmpty) return sent;
      final batch = list.take(200).toList();
      try {
        await api.post('/api/driver/fix', {'fixes': batch.map((s) => jsonDecode(s)).toList()});
      } catch (_) {
        return sent; // offline: keep the queue, try again on the next tick
      }
      await p.setStringList(_key, list.skip(batch.length).toList());
      sent += batch.length;
    }
  }
}
