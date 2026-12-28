<?php

namespace App\Support;

use PDO;
use Throwable;

final class PdoValue
{
    /**
     * Returns the first column of the first row, or throws the caller's error when the query cannot run.
     */
    public static function first(PDO $pdo, string $sql, Throwable $error): mixed
    {
        $statement = $pdo->query($sql);
        if ($statement === false) {
            throw $error;
        }

        return $statement->fetchColumn();
    }
}
