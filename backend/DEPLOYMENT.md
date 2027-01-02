# Production deployment

This guide covers deploying the Django backend with Gunicorn and WhiteNoise. Run
commands from the `backend` directory.

## Install

Use Python 3.12 and install the pinned backend dependencies in a virtual
environment:

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

On Windows, activate the environment with `.venv\Scripts\activate`.

## Configure production environment

Set environment variables through the hosting platform's secret/environment
configuration, not in source control or the container image. At minimum, set:

| Variable | Production value |
| --- | --- |
| `SECRET_KEY` | A unique, long, randomly generated secret |
| `DEBUG` | `False` |
| `ALLOWED_HOSTS` | Comma-separated backend hostnames, without schemes |
| `DB_NAME` | Production database name |
| `DB_USER` | Production database user |
| `DB_PASSWORD` | Database password, stored as a secret |
| `DB_HOST` | Production database hostname |
| `DB_PORT` | Database port; defaults to `5432` |
| `DB_SSLMODE` | Database TLS mode; defaults to `require` |
| `DB_CONN_MAX_AGE` | Optional integer connection lifetime in seconds; defaults to `0` |
| `CORS_ALLOWED_ORIGINS` | Comma-separated exact frontend origins, including `https://` |

Configure email delivery with `EMAIL_BACKEND`, `EMAIL_HOST`, `EMAIL_PORT`,
`EMAIL_USE_TLS`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, and
`DEFAULT_FROM_EMAIL`. Set `PASSWORD_RESET_FRONTEND_URL` to the HTTPS frontend
origin used for password-reset links. If the application uses Paystack, provide
`PAYSTACK_PUBLIC_KEY` and `PAYSTACK_SECRET_KEY` through the secret store.

`LOG_LEVEL` controls project and root log levels, and `DJANGO_LOG_LEVEL`
controls Django's logger. Both default to `INFO`; use a production-appropriate
level such as `INFO` or `WARNING`. Do not log secrets, passwords, JWTs, reset
tokens/links, or payment credentials.

When `DEBUG=False`, the current settings enable HTTPS redirection, secure
session and CSRF cookies, HSTS for one year (including subdomains), and
`X_FRAME_OPTIONS = 'DENY'`. Serve the application only over HTTPS, use a
production-only secret key, set exact allowed hosts and CORS origins, and keep
database, email, and payment credentials out of source control. Enable HSTS
only when every covered hostname and subdomain supports HTTPS.

## Apply migrations and collect static files

With the production environment configured and database connectivity verified,
run:

```sh
python manage.py migrate --noinput
python manage.py collectstatic --noinput
```

`STATIC_ROOT` remains `backend/staticfiles`. WhiteNoise serves the collected
static assets using compressed manifest storage; run `collectstatic` on each
release after installing dependencies and before starting application workers.
Do not delete or rename hashed static assets while clients may still reference
them.

## Start the application

The WSGI application is `pgms.wsgi:application`. For example:

```sh
gunicorn pgms.wsgi:application --bind 0.0.0.0:8000 --workers 3 --error-logfile -
```

Run Gunicorn under the platform's process manager/container supervisor and
choose worker counts based on available resources. The command intentionally
does not enable access logs, which can record sensitive URL paths such as
password-reset tokens. Send application logs to the platform's console log
collector and restrict access and retention appropriately.

## HTTPS and reverse proxies

Terminate TLS at the hosting platform or a maintained reverse proxy, and
forward requests to Gunicorn over a private interface/network. Configure the
proxy to preserve the original host and to overwrite forwarded scheme headers.
The current settings redirect HTTP to HTTPS. If TLS terminates at a trusted
proxy, Django may need `SECURE_PROXY_SSL_HEADER` configured for the proxy's
scheme header to avoid redirect loops; only trust a header that the proxy
overwrites and clients cannot spoof. Keep direct access to Gunicorn restricted
so clients cannot bypass the proxy's TLS and header handling.

WhiteNoise serves only static files. Uploaded media remains on the configured
local filesystem storage at `MEDIA_ROOT` (`backend/media` by default) and is
not served by WhiteNoise in production. Mount that path on persistent storage,
back it up, and serve media separately through an authenticated application
endpoint, a protected reverse-proxy location, or an object-storage service.
Never rely on an ephemeral application container filesystem for uploaded files.

## Database connection age

`DB_CONN_MAX_AGE` is read as an integer and passed to Django's database
`CONN_MAX_AGE`; it defaults to `0`, which closes database connections at the
end of each request. Set a positive value in seconds only after considering
the database provider's idle-connection timeout and connection limits across
all Gunicorn workers. Use `0` if persistent connections are not supported or
not desired.
