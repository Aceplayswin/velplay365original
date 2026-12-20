from unittest.mock import patch

from django.http import HttpResponse
from django.test import RequestFactory, SimpleTestCase, override_settings

from core.graphql_rate_limit import GraphQLRateLimitMiddleware


@override_settings(GRAPHQL_REQUESTS_PER_MINUTE=1, GRAPHQL_TRUSTED_PROXIES={'127.0.0.1'})
class GraphQLRateLimitTests(SimpleTestCase):
    def setUp(self):
        self.middleware = GraphQLRateLimitMiddleware(lambda request: HttpResponse())
        self.requests = RequestFactory()

    def send(self, peer, forwarded='', path='/graphql'):
        request = self.requests.post(path, REMOTE_ADDR=peer, HTTP_X_FORWARDED_FOR=forwarded)
        return self.middleware(request)

    @patch('core.graphql_rate_limit.time', return_value=61)
    def test_limit_is_per_ip_and_expires(self, clock):
        self.assertEqual(self.send('192.0.2.1').status_code, 200)
        response = self.send('::ffff:192.0.2.1', '192.0.2.9')
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response['Retry-After'], '59')
        self.assertEqual(self.send('192.0.2.2').status_code, 200)
        self.assertEqual(self.send('192.0.2.1', path='/health').status_code, 200)
        clock.return_value = 120
        self.assertEqual(self.send('192.0.2.1').status_code, 200)

    @patch('core.graphql_rate_limit.time', return_value=61)
    def test_local_proxy_separates_clients(self, clock):
        self.assertEqual(self.send('127.0.0.1', '192.0.2.1').status_code, 200)
        self.assertEqual(self.send('127.0.0.1', '192.0.2.9, 192.0.2.1').status_code, 429)
        self.assertEqual(self.send('127.0.0.1', '192.0.2.2').status_code, 200)
