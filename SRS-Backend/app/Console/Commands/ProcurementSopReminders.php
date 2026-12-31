<?php

namespace App\Console\Commands;

use App\Models\Notification;
use App\Models\ProcurementSupplier;
use App\Models\User;
use App\Services\ProcurementSopPolicy;
use Illuminate\Console\Command;

class ProcurementSopReminders extends Command
{
    protected $signature = 'procurement:dispatch-sop-reminders';
    protected $description = 'Dispatch monthly PRF and vendor re-evaluation reminders required by the procurement SOP';

    public function handle(): int
    {
        $today = now();

        if ($today->day >= 15 && $today->day <= 20) {
            $period = $today->copy()->addMonth()->format('Y-m');
            $dedupeKey = "procurement-prf-reminder-{$period}";
            $activeUsersCount = User::where('is_active', true)->count();
            $notifiedUsersCount = Notification::where('dedupe_key', $dedupeKey)
                ->distinct('user_id')
                ->count('user_id');

            if ($notifiedUsersCount < $activeUsersCount) {
                User::where('is_active', true)
                    ->whereNotIn('id', Notification::where('dedupe_key', $dedupeKey)->select('user_id'))
                    ->pluck('id')->each(function ($userId) use ($dedupeKey) {
                        Notification::notifyUser(
                            $userId,
                            'procurement_monthly_prf_reminder',
                            'Submit next month purchase requirements',
                            'Please submit required materials through the Purchase Request Form before the monthly budget is prepared.',
                            ['path' => '/purchase-request/new'],
                            false,
                            ['category' => 'report', 'dedupe_key' => $dedupeKey]
                        );
                    });
            }
        }

        // Due again, or never evaluated and just reached the transactions for the first one.
        $dueSuppliers = ProcurementSupplier::where(fn ($q) => $q
                ->where('next_evaluation_at', '<=', $today->copy()->addDays(ProcurementSopPolicy::EVALUATION_OPENS_DAYS_BEFORE))
                ->orWhere(fn ($first) => $first->whereNull('last_evaluated_at')->whereNull('next_evaluation_at')
                    ->where('successful_deliveries', '>=', ProcurementSopPolicy::FIRST_EVALUATION_AFTER)))
            ->whereNotIn('status', ['suspended'])
            ->get();

        foreach ($dueSuppliers as $supplier) {
            $first = !$supplier->next_evaluation_at;
            foreach (['admin', 'procurement', 'purchasing'] as $role) {
                Notification::notifyRole(
                    $role,
                    'procurement_vendor_evaluation_due',
                    $first ? 'First vendor evaluation due' : 'Vendor evaluation due',
                    $first
                        ? "{$supplier->company_name} completed {$supplier->successful_deliveries} transactions and is ready for its first evaluation."
                        : "{$supplier->company_name} is due for performance evaluation on {$supplier->next_evaluation_at->format('d/m/Y')}.",
                    ['path' => '/procurement/records?tab=suppliers'],
                    false,
                    ['category' => 'report', 'priority' => 'warn', 'dedupe_key' => "vendor-evaluation-{$supplier->id}-".($first ? 'first' : $supplier->next_evaluation_at->format('Y-m-d'))]
                );
            }
        }

        return self::SUCCESS;
    }
}
