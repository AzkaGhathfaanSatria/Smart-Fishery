#pragma once
// Root CA untuk server HTTPS (Langkah B). Hanya dipakai jika URL diawali https://
// Cara mengambil (Linux/macOS/Git Bash), ganti HOST dengan domain server:
//   openssl s_client -showcerts -connect HOST:443 -servername HOST </dev/null
// Salin sertifikat PALING BAWAH dari rantai (root/intermediate teratas) ke sini.
// Jika server me-redirect ke domain lain (mis. GitHub Releases ke
// objects.githubusercontent.com), tempel root CA domain itu juga di bawahnya.
static const char ROOT_CA_PEM[] PROGMEM = R"PEM(
-----BEGIN CERTIFICATE-----
TEMPEL_ROOT_CA_DI_SINI
-----END CERTIFICATE-----
)PEM";
