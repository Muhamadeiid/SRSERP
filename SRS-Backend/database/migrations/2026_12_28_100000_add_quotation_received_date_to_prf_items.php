<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * "Quotation Recived Date" of the F09 control sheet is typed by Procurement
 * (decision of 2026-12-28). Lines that already show a date from their quotation
 * start with that date, so nothing disappears from the sheet.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('prf_items', function (Blueprint $table) {
            $table->date('quotation_received_date')->nullable()->after('required_by_date');
        });

        $wholePrf = DB::table('procurement_quotations')->where('selected', true)->whereNotNull('received_date')->pluck('received_date', 'prf_id');
        foreach ($wholePrf as $prfId => $date) {
            DB::table('prf_items')->where('prf_id', $prfId)->update(['quotation_received_date' => $date]);
        }
        $perItem = DB::table('procurement_quotation_items as i')
            ->join('procurement_quotations as q', 'q.id', '=', 'i.quotation_id')
            ->whereNotNull('q.received_date')->orderBy('i.id')->pluck('q.received_date', 'i.prf_item_id');
        foreach ($perItem as $itemId => $date) {
            DB::table('prf_items')->where('id', $itemId)->update(['quotation_received_date' => $date]);
        }
    }

    public function down(): void
    {
        Schema::table('prf_items', fn (Blueprint $table) => $table->dropColumn('quotation_received_date'));
    }
};
