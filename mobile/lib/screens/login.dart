import 'package:flutter/material.dart';
import '../services/api.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.api, required this.onSignedIn});
  final Api api;
  final void Function(Session) onSignedIn;
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final id = TextEditingController();
  final pw = TextEditingController();
  final code = TextEditingController();
  bool needsCode = false, busy = false;
  String? error;

  Future<void> submit() async {
    setState(() { busy = true; error = null; });
    try {
      final s = await widget.api.login(id.text.trim(), pw.text, code: needsCode ? code.text.trim() : null);
      widget.onSignedIn(s);
    } on ApiError catch (e) {
      setState(() { error = e.message; needsCode = e.body['needsCode'] == true || needsCode; });
    } catch (e) {
      setState(() => error = 'Could not reach the server.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.all(24), children: [
          const SizedBox(height: 40),
          const Text('Safe Corridor', textAlign: TextAlign.center, style: TextStyle(fontSize: 28, fontWeight: FontWeight.w600)),
          const Text('Drivers, boarding agents and passengers', textAlign: TextAlign.center, style: TextStyle(color: Colors.white54)),
          const SizedBox(height: 32),
          TextField(controller: id, decoration: const InputDecoration(labelText: 'Email or username'), keyboardType: TextInputType.emailAddress, autocorrect: false),
          TextField(controller: pw, decoration: const InputDecoration(labelText: 'Password'), obscureText: true),
          if (needsCode) TextField(controller: code, decoration: const InputDecoration(labelText: 'Two-step code'), keyboardType: TextInputType.number),
          const SizedBox(height: 16),
          if (error != null) Text(error!, style: const TextStyle(color: Color(0xFFE5484D))),
          const SizedBox(height: 8),
          FilledButton(onPressed: busy ? null : submit, child: Text(busy ? 'Signing in…' : 'Sign in')),
        ]),
      ),
    );
  }
}
