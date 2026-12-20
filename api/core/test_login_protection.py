from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch

from django.db import connections
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from core.models import Affiliate, LoginAlert, LoginAttempt, User
from core.services import hash_password


def captcha_verifier(request):
    return request.headers.get('X-Test-Captcha') == 'passed'


class LoginProtectionTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create(username='desk@example.com', role='admin',
                                         password_hash=hash_password('correct-password'))

    def login(self, password='wrong', **headers):
        return self.client.post('/api/v1/admin/auth/login', {
            'username': 'DESK@example.com', 'password': password,
        }, content_type='application/json', **headers)

    @patch('core.login_protection.file_log_store.append')
    def test_escalation_across_ips_and_reset(self, append):
        now = timezone.now()
        with patch('core.login_protection.timezone.now', return_value=now) as clock:
            for count in range(1, 21):
                response = self.login(REMOTE_ADDR=f'192.0.2.{count}')
                if count < 5:
                    self.assertEqual(response.status_code, 401)
                    continue
                seconds = 30 if count < 10 else 300 if count < 20 else 1800
                self.assertEqual(response.status_code, 429)
                self.assertEqual(int(response['Retry-After']), seconds)
                self.assertEqual(self.login('correct-password').status_code, 429)
                self.assertEqual(LoginAttempt.objects.get().failures, count)
                clock.return_value += timedelta(seconds=seconds)
            alert = LoginAlert.objects.get()
            self.assertEqual((alert.account_id, alert.ip_address), (self.admin.id, '192.0.2.20'))
            self.assertEqual(self.login('correct-password').status_code, 200)
            self.assertFalse(LoginAttempt.objects.exists())

    @override_settings(LOGIN_CAPTCHA_VERIFIER='core.test_login_protection.captcha_verifier')
    def test_optional_captcha_after_three(self):
        for _ in range(3):
            self.assertEqual(self.login().status_code, 401)
        self.assertTrue(self.login('correct-password').json()['captchaRequired'])
        self.assertEqual(LoginAttempt.objects.get().failures, 3)
        self.assertEqual(self.login('correct-password', HTTP_X_TEST_CAPTCHA='passed').status_code, 200)

    def test_affiliate_email_and_code_share_one_counter(self):
        partner = Affiliate.objects.create(code='PARTNER', name='Partner', email='partner@example.com')
        for index, identifier in enumerate([partner.code, partner.email] * 3):
            response = self.client.post('/api/v1/affiliate/auth/login',
                                        {'email': identifier, 'password': 'wrong'},
                                        content_type='application/json')
            self.assertEqual(response.status_code, 401 if index < 4 else 429)

    def test_old_failures_expire(self):
        self.login()
        LoginAttempt.objects.update(failures=19, updated_at=timezone.now() - timedelta(days=2))
        self.assertEqual(self.login().status_code, 401)
        self.assertEqual(LoginAttempt.objects.get().failures, 1)

    @override_settings(DEMO_ENVIRONMENT_ENABLED=False)
    def test_all_login_forms_have_independent_counters(self):
        for prefix, field in [('', 'phone'), ('admin/', 'username'), ('agent/', 'username'),
                              ('affiliate/', 'email'), ('affiliate-manager/', 'loginId')]:
            url = f'/api/v1/{prefix}auth/login'
            body = {field: '1234567890', 'password': 'wrong'}
            for _ in range(4):
                self.assertEqual(self.client.post(url, body, content_type='application/json').status_code, 401)
            self.assertEqual(self.client.post(url, body, content_type='application/json').status_code, 429)


class ConcurrentLoginTests(TransactionTestCase):
    def test_simultaneous_first_attempts(self):
        barrier = Barrier(6)

        def attempt(_):
            try:
                barrier.wait(timeout=10)
                return Client().post('/api/v1/admin/auth/login', {
                    'username': 'parallel-test', 'password': 'wrong',
                }, content_type='application/json').status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=6) as workers:
            statuses = list(workers.map(attempt, range(6)))
        self.assertCountEqual(statuses, [401] * 4 + [429] * 2)
        self.assertEqual(LoginAttempt.objects.get(failures=5).failures, 5)
