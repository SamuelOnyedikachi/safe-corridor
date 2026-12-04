import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

class ApiError implements Exception {
  ApiError(this.status, this.message, [this.body = const {}]);
  final int status;
  final String message;
  final Map<String, dynamic> body;
  @override
  String toString() => message;
}

class Session {
  Session(this.token, this.name, this.roles);
  final String token;
  final String name;
  final List<String> roles;
  bool hasRole(String r) => roles.contains(r);
}

/// JSON client. Every call sends `Authorization: Bearer <token>`; the server runs the same permission checks as the website.
class Api {
  Api(this.baseUrl);
  final String baseUrl;
  final _store = const FlutterSecureStorage();
  String? _token;

  Map<String, String> get _headers => {'content-type': 'application/json', if (_token != null) 'authorization': 'Bearer $_token'};
  Uri _u(String path) => Uri.parse('$baseUrl$path');

  Future<Map<String, dynamic>> _decode(http.Response r) async {
    final body = r.body.isEmpty ? <String, dynamic>{} : (jsonDecode(r.body) as Map<String, dynamic>);
    if (r.statusCode >= 400) throw ApiError(r.statusCode, (body['error'] ?? 'Request failed (${r.statusCode})').toString(), body);
    return body;
  }

  Future<Map<String, dynamic>> get(String path) async => _decode(await http.get(_u(path), headers: _headers).timeout(const Duration(seconds: 20)));
  Future<Map<String, dynamic>> post(String path, Map<String, dynamic> body) async =>
      _decode(await http.post(_u(path), headers: _headers, body: jsonEncode(body)).timeout(const Duration(seconds: 20)));

  Future<Session> login(String identifier, String password, {String? code, String app = 'flutter'}) async {
    final j = await post('/api/mobile/login', {'identifier': identifier, 'password': password, if (code != null) 'code': code, 'app': app, 'device': 'flutter'});
    _token = j['token'] as String;
    await _store.write(key: 'sc_token', value: _token);
    return _session(j);
  }

  Session _session(Map<String, dynamic> j) {
    final roles = ((j['roles'] as List?) ?? []).map((r) => (r as Map)['role'].toString()).toList();
    return Session(_token!, ((j['user'] as Map?)?['name'] ?? '').toString(), roles);
  }

  Future<Session?> restore() async {
    _token = await _store.read(key: 'sc_token');
    if (_token == null) return null;
    try {
      return _session(await get('/api/mobile/me'));
    } catch (_) {
      _token = null;
      await _store.delete(key: 'sc_token');
      return null;
    }
  }

  Future<void> logout() async {
    try { await post('/api/mobile/logout', {}); } catch (_) {}
    _token = null;
    await _store.delete(key: 'sc_token');
  }
}
