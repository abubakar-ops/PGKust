import sys
from unittest.mock import Mock, patch

from django.core.cache import cache
from django.urls import reverse
from rest_framework import status
from rest_framework.settings import api_settings
from rest_framework.test import APITestCase

from accounts.models import CustomUser, StudentProfile


class PaymentInitializationThrottleTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = CustomUser.objects.create_user(
            email='throttle-student@example.com',
            password='test-password',
            role=CustomUser.Role.STUDENT,
        )
        StudentProfile.objects.create(
            user=self.user,
            programme=StudentProfile.Programme.MSC,
            matric_number='MSC-THROTTLE-1',
            admission_year=2025,
            status=StudentProfile.Status.ACTIVE,
        )
        self.client.force_authenticate(self.user)

    def tearDown(self):
        cache.clear()
        super().tearDown()

    def test_paystack_initialization_enforces_scoped_rate_without_external_requests(self):
        request_limit = int(
            api_settings.DEFAULT_THROTTLE_RATES['paystack_initialization'].split('/')[0]
        )
        requests_module = Mock()
        requests_module.post.return_value.json.return_value = {
            'status': True,
            'data': {
                'authorization_url': 'https://paystack.example.test/checkout',
                'reference': 'test-reference',
            },
        }

        with patch.dict(sys.modules, {'requests': requests_module}):
            for _ in range(request_limit):
                response = self.client.post(
                    reverse('fees:pay_online_init'),
                    {'amount': '50000'},
                    format='json',
                )
                self.assertNotEqual(
                    response.status_code,
                    status.HTTP_429_TOO_MANY_REQUESTS,
                )

            response = self.client.post(
                reverse('fees:pay_online_init'),
                {'amount': '50000'},
                format='json',
            )

        self.assertEqual(response.status_code, status.HTTP_429_TOO_MANY_REQUESTS)
        self.assertEqual(requests_module.post.call_count, request_limit)
