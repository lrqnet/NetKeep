<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;

class OxidizedClient
{
    private function client(bool $retry = true): PendingRequest
    {
        $client = Http::baseUrl(rtrim((string) config('netkeep.oxidized.url'), '/'))
            ->acceptJson()
            ->timeout((int) config('netkeep.oxidized.timeout', 10));

        return $retry ? $client->retry(2, 250, throw: false) : $client;
    }

    /**
     * @return array<string, mixed>
     */
    public function health(): array
    {
        try {
            $response = $this->client()->get('/nodes.json');
            $nodes = OxidizedApiResponse::nodes($response);

            return [
                'ok' => $nodes !== null,
                'status' => $response->status(),
                'nodes' => count($this->withoutBootstrapNode($nodes ?? [])),
            ];
        } catch (\Throwable) {
            return ['ok' => false, 'status' => 0];
        }
    }

    public function reload(): bool
    {
        try {
            return OxidizedApiResponse::reloaded($this->client()->get('/reload'));
        } catch (ConnectionException) {
            return false;
        }
    }

    public function collect(string $node, string $runUuid): bool
    {
        $response = $this->client(false)->put('/node/next/'.rawurlencode($node).'.json', [
            'from' => 'netkeep:'.$runUuid,
        ]);

        return OxidizedApiResponse::accepted($response);
    }

    /**
     * @return array<int, mixed>
     */
    public function nodes(): array
    {
        $response = $this->client()->get('/nodes.json');

        return $this->withoutBootstrapNode(OxidizedApiResponse::nodes($response) ?? []);
    }

    /**
     * @param  array<int, mixed>  $nodes
     * @return array<int, mixed>
     */
    private function withoutBootstrapNode(array $nodes): array
    {
        return array_values(array_filter(
            $nodes,
            static fn (mixed $node): bool => ! is_array($node)
                || ($node['name'] ?? null) !== '__netkeep_bootstrap__',
        ));
    }
}
