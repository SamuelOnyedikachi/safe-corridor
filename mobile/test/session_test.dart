import 'package:flutter_test/flutter_test.dart';
import 'package:safecorridor_mobile/services/api.dart';

void main() {
  test('mode is picked from roles', () {
    final s = Session('t', 'Driver One', ['driver']);
    expect(s.hasRole('driver'), isTrue);
    expect(s.hasRole('park_clerk'), isFalse);
  });
  test('api error carries the server message', () {
    final e = ApiError(401, 'Enter your two-step code.', {'needsCode': true});
    expect(e.toString(), 'Enter your two-step code.');
    expect(e.body['needsCode'], isTrue);
  });
}
