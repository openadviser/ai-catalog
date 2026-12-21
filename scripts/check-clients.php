<?php

declare(strict_types=1);

use OpenAdviser\AiCatalog\CatalogLoader;
use OpenAdviser\AiCatalog\ErrorCode;
use OpenAdviser\AiCatalog\Exception\LoadException;
use OpenAdviser\AiCatalog\Exception\PriceException;
use OpenAdviser\AiCatalog\PriceRequest;
use OpenAdviser\AiCatalog\Pricing;

require __DIR__.'/../clients/php/vendor/autoload.php';

$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
$bytes = file_get_contents($argv[1].'/catalog.json');
$sidecar = file_get_contents($argv[1].'/catalog.json.sha256');
$loader = new CatalogLoader();
$catalog = $loader->loadWithSidecar($bytes, $sidecar);
if ($catalog->version !== $input['version'] || $catalog->sha256 !== $input['sha256']) {
    throw new RuntimeException('The clients loaded different catalogs.');
}
try {
    $loader->loadWithSidecar($bytes."\n", $sidecar);
    throw new RuntimeException('The loader accepted a digest mismatch.');
} catch (LoadException $error) {
    if ($loader->lastGood() !== $catalog || $error->errorCode !== ErrorCode::HashMismatch) {
        throw $error;
    }
}

foreach ($input['cases'] as $case) {
    $request = PriceRequest::fromArray($case['request']);
    try {
        $price = $catalog->price($request);
    } catch (PriceException $error) {
        if (($case['error'] ?? null) === $error->errorCode->value) {
            continue;
        }
        throw $error;
    }
    if (isset($case['error'])) {
        throw new RuntimeException("Expected {$case['error']} for {$request->modelId} at {$request->at}");
    }
    if ($price->basisSha256 !== ($case['basisSha256'] ?? null)) {
        throw new RuntimeException("Pricing basis mismatch for {$request->modelId} at {$request->at}");
    }
    $replay = Pricing::priceFromBasis($price->basis, $price->basisSha256, $request->usage);
    foreach (['exact', 'booked', 'estimate', 'currency', 'schedule'] as $field) {
        if ($price->$field !== $case[$field] || $replay->$field !== $case[$field]) {
            throw new RuntimeException("Mismatched $field for {$request->modelId} at {$request->at}");
        }
    }
}
