<?php

// This fixture accepts one local connection and never stores or forwards a message.
if (PHP_SAPI !== 'cli' || ! filter_var(getenv('NETKEEP_INTEGRATION_TESTS'), FILTER_VALIDATE_BOOL)) {
    exit(2);
}

umask(0077);
$directory = $argv[1];
$key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_RSA, 'private_key_bits' => 2048]);
$request = openssl_csr_new(['commonName' => 'smtp.netkeep.invalid'], $key, ['digest_alg' => 'sha256']);
$certificate = openssl_csr_sign($request, null, $key, 1, ['digest_alg' => 'sha256']);
if (! openssl_x509_export_to_file($certificate, $directory.'/certificate.pem')
    || ! openssl_pkey_export_to_file($key, $directory.'/key.pem')) {
    throw new RuntimeException('Could not create temporary SMTP fixture credentials.');
}

$context = stream_context_create(['ssl' => [
    'local_cert' => $directory.'/certificate.pem',
    'local_pk' => $directory.'/key.pem',
]]);
$server = stream_socket_server('tcp://127.0.0.1:0', $errno, $error, STREAM_SERVER_BIND | STREAM_SERVER_LISTEN, $context);
if (! $server) {
    throw new RuntimeException('Could not bind the local SMTP fixture.');
}
echo 'ready '.explode(':', stream_socket_get_name($server, false))[1].PHP_EOL;
$connection = stream_socket_accept($server, 12);
fclose($server);
if (! $connection) {
    throw new RuntimeException('The local SMTP connection timed out.');
}
stream_set_timeout($connection, 8);

$read = static function (string $expected) use ($connection): string {
    $line = fgets($connection, 16384);
    if ($line === false || ! str_starts_with($line, $expected)) {
        throw new RuntimeException('Unexpected SMTP sequence.');
    }

    return rtrim($line, "\r\n");
};
$reply = static function (string $response) use ($connection): void {
    fwrite($connection, $response."\r\n");
};

$reply('220 smtp.netkeep.invalid ESMTP');
$read('EHLO ');
$reply("250-smtp.netkeep.invalid\r\n250 STARTTLS");
$read('STARTTLS');
$reply('220 Ready for TLS');
if (stream_socket_enable_crypto($connection, true, STREAM_CRYPTO_METHOD_TLS_SERVER) !== true) {
    throw new RuntimeException('SMTP fixture TLS negotiation failed.');
}
$read('EHLO ');
$reply("250-smtp.netkeep.invalid\r\n250 AUTH PLAIN");
$auth = base64_decode(substr($read('AUTH PLAIN '), 11), true);
if (! is_string($auth) || ! hash_equals("fixture-user\0fixture-user\0fixture-accepted", $auth)) {
    $reply('535 5.7.8 Authentication failed');
    $read('RSET');
    $reply('250 Reset');
    echo 'rejected'.PHP_EOL;
    exit(0);
}

$reply('235 2.7.0 Authenticated');
$read('MAIL FROM:<accounts@netkeep.invalid>');
$reply('250 Sender accepted');
$read('RCPT TO:<fixture@netkeep.invalid>');
$reply('250 Recipient accepted');
$read('DATA');
$reply('354 End with dot');
$bytes = 0;
while (($line = $read('')) !== '.') {
    $bytes += strlen($line);
    if ($bytes > 524288) {
        throw new RuntimeException('Unexpected SMTP message size.');
    }
}
if ($bytes === 0) {
    throw new RuntimeException('Empty SMTP message.');
}
$reply('250 Message received');
$read('QUIT');
$reply('221 Goodbye');
fclose($connection);
echo 'delivered'.PHP_EOL;
