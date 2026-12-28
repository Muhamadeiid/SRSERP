<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * PRF-EG1-2026-0225 becomes PRF-EG1-0225-2026, and the same for POs
 * (decision of 2026-12-28). Only the order of the parts changes.
 */
return new class extends Migration
{
    private const YEAR_FIRST = '/^((?:DELETED-\d+-)?(?:PRF|POF)-EG1)-(20\d\d)-(\d+)((?:-VOID(?:-\d+)?)?)$/';
    private const YEAR_LAST = '/^((?:DELETED-\d+-)?(?:PRF|POF)-EG1)-(\d+)-(20\d\d)((?:-VOID(?:-\d+)?)?)$/';

    public function up(): void
    {
        $this->swap(self::YEAR_FIRST, self::YEAR_LAST);
    }

    public function down(): void
    {
        $this->swap(self::YEAR_LAST, self::YEAR_FIRST);
    }

    private function swap(string $from, string $alreadyDone): void
    {
        DB::transaction(function () use ($from, $alreadyDone) {
            foreach ([['prfs', 'prf_number'], ['prfs', 'deleted_prf_number'], ['purchase_orders', 'po_number']] as [$table, $column]) {
                foreach (DB::table($table)->whereNotNull($column)->orderBy('id')->pluck($column, 'id') as $id => $number) {
                    if (preg_match($alreadyDone, $number) || ! preg_match($from, $number, $m)) {
                        continue;
                    }
                    DB::table($table)->where('id', $id)->update([$column => "{$m[1]}-{$m[3]}-{$m[2]}{$m[4]}"]);
                }
            }
        });
    }
};
