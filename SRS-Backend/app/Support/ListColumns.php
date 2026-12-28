<?php

namespace App\Support;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Schema;

/**
 * Signature images are stored in the row itself, so a list that selects every
 * column reads and sends all of them. Lists use this to leave them out; the
 * single-record endpoints still return them.
 */
class ListColumns
{
    /** Every column of the model's table except the given ones. */
    public static function without(Model $model, array $columns): array
    {
        $table = $model->getTable();

        return array_map(
            fn (string $column) => "{$table}.{$column}",
            array_values(array_diff(Schema::getColumnListing($table), $columns))
        );
    }
}
