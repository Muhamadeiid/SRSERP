<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * IGI-EG1-2026-0001 becomes IGI-EG1-0001-2026, like the PRF and PO numbers
 * (decision of 2026-12-28). Only the order of the parts changes.
 */
return new class extends Migration
{
    private const YEAR_FIRST = '/^(IGI-EG1)-(20\d\d)-(\d+)$/';
    private const YEAR_LAST = '/^(IGI-EG1)-(\d+)-(20\d\d)$/';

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
            foreach (DB::table('incoming_goods_inspections')->orderBy('id')->pluck('igi_number', 'id') as $id => $number) {
                if (preg_match($alreadyDone, $number) || ! preg_match($from, $number, $m)) {
                    continue;
                }
                DB::table('incoming_goods_inspections')->where('id', $id)->update(['igi_number' => "{$m[1]}-{$m[3]}-{$m[2]}"]);
            }
        });
    }
};
