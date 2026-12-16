"""An admin account holds one console session at a time.

    python manage.py test core.test_admin_sessions

* Signing in on a new device signs out the one before.
* A password change signs the account out of every device. Whoever changed
  their own password stays signed in on the device they used.

Needs a MySQL user allowed to create the test database (see
core/test_affiliate_managers.py): the real ``database/init.sql`` is loaded
into Django's empty test database.
"""

import json

from django.conf import settings
from django.db import DatabaseError, connection
from django.test import RequestFactory, TestCase

from core.auth_jwt import sign_token
from core.middleware import JWTAuthenticationMiddleware
from core.models import User
from core.services import hash_password, login_admin

ME = '/api/v1/admin/access/me'
PASSWORD = 'correct-horse-1'
NEW_PASSWORD = 'battery-staple-2'
ER_EMPTY_QUERY = 1065


def setUpModule():
    if connection.vendor != 'mysql':
        return
    schema = (settings.BASE_DIR / 'database' / 'init.sql').read_text(encoding='utf-8')
    schema = schema.split('\nDELIMITER ', 1)[0]
    with connection.cursor() as cursor:
        for statement in schema.split(';\n'):
            try:
                cursor.execute(statement)
            except DatabaseError as exc:
                if exc.args[0] != ER_EMPTY_QUERY:
                    raise
    connection.close()


class AdminSessionTests(TestCase):
    def setUp(self):
        self.owner = self._admin('owner@example.com')
        self.other = self._admin('desk@example.com')

    def _admin(self, email):
        return User.objects.create(
            username=email, role=User.Role.ADMIN, password_hash=hash_password(PASSWORD),
        )

    def _login(self, admin, password=PASSWORD):
        return login_admin(admin.username, password)['token']

    def _call(self, method, path, token, body=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(body) if body is not None else None,
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token}',
        )

    def assertSignedIn(self, token):
        self.assertEqual(self._call('get', ME, token).status_code, 200)

    def assertSignedOut(self, token):
        r = self._call('get', ME, token)
        self.assertEqual(r.status_code, 401)
        self.assertEqual(r.json()['code'], 'SESSION_REVOKED')

    def test_a_new_login_signs_out_the_previous_device(self):
        laptop = self._login(self.owner)
        self.assertSignedIn(laptop)

        phone = self._login(self.owner)

        self.assertSignedOut(laptop)
        self.assertSignedIn(phone)

    def test_other_accounts_are_not_affected_by_a_login(self):
        theirs = self._login(self.other)
        self._login(self.owner)
        self.assertSignedIn(theirs)

    def test_a_token_issued_before_single_session_is_refused(self):
        self.assertSignedOut(sign_token({'sub': self.owner.id, 'role': 'admin'}))

    def test_a_superseded_token_carries_no_identity_anywhere(self):
        # GraphQL and the demo routing read request.auth, not require_auth.
        stale = self._login(self.owner)
        self._login(self.owner)
        request = RequestFactory().get('/', HTTP_AUTHORIZATION=f'Bearer {stale}')
        JWTAuthenticationMiddleware(lambda req: None)(request)
        self.assertIsNone(request.auth)

    def test_changing_your_own_password_keeps_only_this_device(self):
        here = self._login(self.owner)
        stolen_copy = here

        r = self._call('patch', f'/api/v1/admin/staff/{self.owner.id}', here,
                       {'password': NEW_PASSWORD})

        self.assertEqual(r.status_code, 200)
        fresh = r.json()['token']
        self.assertSignedIn(fresh)
        self.assertSignedOut(stolen_copy)
        self._login(self.owner, NEW_PASSWORD)

    def test_changing_someone_elses_password_signs_them_out_everywhere(self):
        mine = self._login(self.owner)
        theirs = self._login(self.other)

        r = self._call('patch', f'/api/v1/admin/staff/{self.other.id}', mine,
                       {'password': NEW_PASSWORD})

        self.assertEqual(r.status_code, 200)
        self.assertNotIn('token', r.json())
        self.assertSignedOut(theirs)
        self.assertSignedIn(mine)

    def test_other_edits_leave_sessions_alone(self):
        mine = self._login(self.owner)
        theirs = self._login(self.other)

        r = self._call('patch', f'/api/v1/admin/staff/{self.other.id}', mine,
                       {'full_name': 'Front Desk'})

        self.assertEqual(r.status_code, 200)
        self.assertSignedIn(theirs)

    def test_change_password_endpoint_keeps_only_this_device(self):
        here = self._login(self.owner)

        r = self._call('post', '/api/v1/auth/change-password', here,
                       {'currentPassword': PASSWORD, 'newPassword': NEW_PASSWORD})

        self.assertEqual(r.status_code, 200)
        self.assertSignedIn(r.json()['token'])
        self.assertSignedOut(here)
