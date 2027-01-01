<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Leave and overtime numbers restart at 0001 for forms dated 2027 or later
 * (decision of 2027-01-01). Forms of 2027 approved before this update took a
 * number from the old series; they move to the new one in form-date order.
 * Forms dated 2026 or earlier are not touched.
 */
return new class extends Migration
{
    public function up(): void
    {
        $formDate = "(CASE WHEN type = 'otr' THEN COALESCE(ot_date, request_date, DATE(created_at)) ELSE COALESCE(request_date, DATE(created_at)) END)";

        DB::transaction(function () use ($formDate) {
            $next = [];
            DB::table('leave_requests')
                ->whereNotNull('tracking_no')
                ->whereNotIn('status', ['cancelled', 'rejected', 'rescheduled'])
                ->whereRaw("{$formDate} >= '2027-01-01'")
                ->orderByRaw($formDate)->orderBy('created_at')->orderBy('id')
                ->lockForUpdate()
                ->get(['id', 'tracking_no', DB::raw("{$formDate} as form_date")])
                ->each(function ($row) use (&$next) {
                    if (! preg_match('/^((?:LRF|OTR)-[A-Z0-9]+-)\d+$/i', (string) $row->tracking_no, $m)) return;
                    $series = strtoupper($m[1]) . substr((string) $row->form_date, 0, 4);
                    $next[$series] = ($next[$series] ?? 0) + 1;
                    $number = strtoupper($m[1]) . str_pad((string) $next[$series], 4, '0', STR_PAD_LEFT);
                    if ($number === $row->tracking_no) return;
                    DB::table('leave_requests')->where('id', $row->id)->update(['tracking_no' => $number]);
                    Log::info("Leave/overtime #{$row->id} renumbered for 2027: {$row->tracking_no} -> {$number}");
                });
        });
    }

    public function down(): void {}
};
