"""Check a public HTTPS staging origin only when explicitly invoked by the owner."""
import argparse
from http.client import HTTPSConnection
from urllib.parse import urlsplit
from uuid import uuid4


def verify(status, body):
    if status != 404 or 'Страница не найдена' not in body.decode('utf-8', errors='replace'):
        raise ValueError(f'Ожидались HTTP 404 и текст «Страница не найдена». Получен HTTP {status}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('origin')
    args = parser.parse_args()
    site = urlsplit(args.origin)
    if (site.scheme != 'https' or not site.hostname or site.username is not None or
            site.path not in ('', '/') or site.query or site.fragment):
        parser.error('Введите HTTPS-адрес тестового домена без пути и авторизации')
    connection = HTTPSConnection(site.hostname, site.port, timeout=12)
    try:
        connection.request('GET', '/missing-' + uuid4().hex, headers={'Accept': 'text/html'})
        response = connection.getresponse()
        verify(response.status, response.read(256 * 1024))
        print('HTTP 404 · Страница не найдена')
    finally:
        connection.close()


if __name__ == '__main__':
    main()
