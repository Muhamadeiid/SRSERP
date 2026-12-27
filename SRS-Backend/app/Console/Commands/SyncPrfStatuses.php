<?php

namespace App\Console\Commands;

use App\Models\Prf;
use App\Services\PrfProgress;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Re-checks approved / completed / closed PRFs (and their POs) against the
 * rule of 2026-12-27: Completed when every item is on a PO, Closed when every
 * PO item is received in approved IGIs. Use --dry-run first to see the list.
 */
class SyncPrfStatuses extends Command
{
    protected $signature = 'prf:sync-status {--dry-run : Only list what would change}';

    protected $description = 'Set PRF and PO statuses from their POs and IGIs';

    public function handle(): int
    {
        $dry = (bool) $this->option('dry-run');
        $rows = [];

        Prf::query()->whereIn('status', ['approved', 'completed', 'closed'])->orderBy('id')
            ->each(function (Prf $prf) use ($dry, &$rows) {
                $s = PrfProgress::summary($prf);
                $to = ! $s['all_on_po'] ? 'approved' : ($s['all_received'] ? 'closed' : 'completed');
                if ($to !== $prf->status) {
                    $rows[] = [$prf->prf_number, $prf->status, $to, "{$s['items_with_po']}/{$s['items']}", "{$s['received_qty']}/{$s['ordered_qty']}"];
                }
                if (! $dry) {
                    DB::transaction(fn () => PrfProgress::sync($prf, null, 'Status re-checked against POs and IGIs'));
                }
            });

        $this->table(['PRF', 'Now', 'Becomes', 'Items on PO', 'Received / ordered'], $rows);
        $this->info(($dry ? 'Would change ' : 'Changed ') . count($rows) . ' PRF(s).');

        return self::SUCCESS;
    }
}
