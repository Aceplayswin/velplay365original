from threading import Lock
from time import time

from django.conf import settings
from django.http import JsonResponse

from core.ip_tracking import trusted_client_ip


class GraphQLRateLimitMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response
        self.window = None
        self.counts = {}
        self.lock = Lock()

    def __call__(self, request):
        if request.path_info == '/graphql':
            peer = trusted_client_ip(request)
            with self.lock:
                minute, elapsed = divmod(int(time()), 60)
                if minute != self.window:
                    self.counts.clear()
                    self.window = minute
                count = self.counts.get(peer, 0)
                if count >= settings.GRAPHQL_REQUESTS_PER_MINUTE:
                    return JsonResponse(
                        {'errors': [{'message': 'Too many requests. Try again shortly.'}]},
                        status=429,
                        headers={'Retry-After': str(60 - elapsed), 'Cache-Control': 'no-store'},
                    )
                self.counts[peer] = count + 1
        return self.get_response(request)
