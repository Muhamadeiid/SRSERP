<?php

namespace App\Services;

use App\Models\IgiItem;
use App\Models\PrfApproval;
use App\Models\ProcurementQuotation;
use App\Models\ProcurementQuotationItem;
use App\Models\ProcurementRejectedGood;
use App\Models\ProcurementSupplier;
use App\Models\PurchaseOrder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;

/**
 * Suggested 1-5 scores for the vendor evaluation (SRS-PRC-P01-F02), worked out
 * from the vendor's own quotations, POs and IGIs since the last evaluation.
 *
 * Each score says where it comes from ("source"), in this order:
 *  - records:    measured (C-01, C-02, C-03, C-06, C-10 only);
 *  - last:       the vendor's previous evaluation;
 *  - assessment: the vendor's F01 supplier assessment.
 * With none of them the score stays empty and Procurement rates it.
 */
class VendorScorecard
{
    /** Highest value for 5, 4, 3 and 2; anything above is 1. */
    private const QUOTE_DAYS = [7, 10, 14, 21];
    private const LATE_DAYS = [0, 3, 7, 14];
    private const BAD_PERCENT = [0, 2, 5, 10];
    private const PRICE_OVER_PERCENT = [0, 5, 15, 30];

    /** F01 answers that speak for a criterion. Quality (C-03) has none. */
    private const ASSESSMENT = [
        'c01' => ['timely_competitive_quotations'],
        'c02' => ['clear_payment_lead_time'],
        'c04' => ['clear_payment_lead_time'],
        'c05' => ['clear_payment_lead_time'],
        'c06' => ['timely_competitive_quotations'],
        'c07' => ['valid_commercial_registration', 'valid_tax_registration'],
        'c08' => ['technical_support_available'],
        'c09' => ['clear_warranty_terms'],
        'c10' => ['ehs_compliant'],
    ];
    /** A yes/no answer shows the vendor meets the requirement, not that it excels. */
    private const ASSESSMENT_YES = 4;
    private const ASSESSMENT_NO = 2;

    /** @return array{since: ?string, scores: array<string, array{score: ?int, basis: string, source: ?string}>} */
    public static function for(ProcurementSupplier $supplier): array
    {
        $since = $supplier->last_evaluated_at?->copy()->startOfDay();
        $quotes = ProcurementQuotation::with('items')->where('supplier_id', $supplier->id)
            ->when($since, fn ($q) => $q->where('received_date', '>=', $since))->get();
        $pos = PurchaseOrder::with(['items:id,po_id', 'igis', 'selectedQuotation:id,supplier_id,lead_time_days'])
            ->where('status', '!=', 'cancelled')
            ->where(fn ($q) => $q->where('supplier_id', $supplier->id)
                ->orWhereHas('selectedQuotation', fn ($x) => $x->where('supplier_id', $supplier->id)))
            ->get();

        [$quality, $ehs] = self::goods($pos, $since);

        $measured = [
            'c01' => self::quotationTime($quotes),
            'c02' => self::deliveryTime($pos, $since),
            'c03' => $quality,
            'c06' => self::price($quotes),
            'c10' => $ehs,
        ];
        $scores = [];
        foreach (range(1, 10) as $n) {
            $key = sprintf('c%02d', $n);
            $scores[$key] = self::withFallback($key, $measured[$key] ?? self::result(null, 'Not recorded in the system'), $supplier);
        }

        return ['since' => $since?->toDateString(), 'scores' => $scores];
    }

    private static function withFallback(string $key, array $measured, ProcurementSupplier $supplier): array
    {
        if ($measured['score'] !== null) {
            return $measured + ['source' => 'records'];
        }
        $last = $supplier->evaluations->first();
        if ($score = (int) ($last?->ratings[$key] ?? 0)) {
            return ['score' => $score, 'basis' => "Same as the evaluation of {$last->evaluation_date->format('d/m/Y')}", 'source' => 'last'];
        }
        // Every answer "no" means the vendor was never assessed.
        $assessed = collect(self::ASSESSMENT)->flatten()->contains(fn ($field) => (bool) $supplier->{$field});
        if ($assessed && isset(self::ASSESSMENT[$key])) {
            $yes = collect(self::ASSESSMENT[$key])->every(fn ($field) => (bool) $supplier->{$field});

            return [
                'score' => $yes ? self::ASSESSMENT_YES : self::ASSESSMENT_NO,
                'basis' => 'Supplier assessment (F01): ' . ($yes ? 'requirement met' : 'requirement not met'),
                'source' => 'assessment',
            ];
        }

        return $measured + ['source' => null];
    }

    private static function score(float $value, array $limits): int
    {
        foreach ($limits as $i => $limit) {
            if ($value <= $limit + 0.0001) {
                return 5 - $i;
            }
        }

        return 1;
    }

    private static function result(?int $score, string $basis): array
    {
        return ['score' => $score, 'basis' => $basis];
    }

    /** Days from the request (the PRF's final approval when no request date was typed) to the quotation. */
    private static function quotationTime(Collection $quotes): array
    {
        $approved = PrfApproval::whereIn('prf_id', $quotes->pluck('prf_id'))->where('role', 'depot_manager')
            ->where('action', 'approved')->orderBy('id')->pluck('acted_at', 'prf_id');
        $days = $quotes->map(function ($quote) use ($approved) {
            $asked = $quote->requested_date ?? ($approved[$quote->prf_id] ?? null);
            if (! $asked || ! $quote->received_date) {
                return null;
            }

            return max(0, Carbon::parse($asked)->startOfDay()->diffInDays($quote->received_date, false));
        })->filter(fn ($d) => $d !== null);
        if ($days->isEmpty()) {
            return self::result(null, 'No quotation with a request and a received date');
        }
        $average = round($days->avg(), 1);

        return self::result(self::score($average, self::QUOTE_DAYS), "{$average} days on average over {$days->count()} quotation(s)");
    }

    /** Last delivery of each PO against its dispatch date + the quoted lead time. */
    private static function deliveryTime(Collection $pos, ?Carbon $since): array
    {
        $late = collect();
        foreach ($pos as $po) {
            $lead = $po->selectedQuotation?->lead_time_days;
            if (! $po->dispatched_at || $lead === null) {
                continue;
            }
            $due = Carbon::parse($po->dispatched_at)->startOfDay()->addDays($lead);
            $arrivals = collect($po->delivery_batches ?? [])->pluck('created_at')
                ->whenEmpty(fn () => $po->igis->pluck('date'))->filter()
                ->map(fn ($d) => Carbon::parse($d)->setTimezone(config('app.timezone'))->startOfDay());
            // Still open: late only once the due date has passed.
            $last = $po->status === 'completed' && $arrivals->isNotEmpty() ? $arrivals->max() : today();
            if ($po->status !== 'completed' && $last->lte($due)) {
                continue;
            }
            if ($since && $last->lt($since)) {
                continue;
            }
            $late->push(max(0, $due->diffInDays($last, false)));
        }
        if ($late->isEmpty()) {
            return self::result(null, 'No delivered PO with a dispatch date and a quoted lead time');
        }
        $average = round($late->avg(), 1);
        $onTime = $late->filter(fn ($d) => $d <= 0)->count();

        return self::result(self::score($average, self::LATE_DAYS), "{$onTime} of {$late->count()} PO(s) on time, {$average} days late on average");
    }

    /** Refused delivery lines and non-compliant IGI lines. @return array{0: array, 1: array} */
    private static function goods(Collection $pos, ?Carbon $since): array
    {
        $total = $bad = 0;
        foreach ($pos as $po) {
            foreach ($po->delivery_batches ?? [] as $batch) {
                if (($batch['status'] ?? null) !== 'reviewed' || ($since && Carbon::parse($batch['reviewed_at'] ?? $batch['created_at'])->lt($since))) {
                    continue;
                }
                $refused = collect($batch['items'])->where('decision', 'rejected')->count();
                $total += $refused;
                $bad += $refused;
            }
        }

        $igis = $pos->flatMap->igis->filter(fn ($igi) => in_array($igi->status, ['approved', 'rejected'], true)
            && (! $since || Carbon::parse($igi->date)->gte($since)))->keyBy('id');
        $lines = IgiItem::whereIn('igi_id', $igis->keys())->get();
        $rejected = ProcurementRejectedGood::whereIn('igi_id', $igis->keys())->get()->groupBy('igi_id');
        $key = fn ($text) => mb_strtolower(trim((string) $text));
        foreach ($lines as $line) {
            $total++;
            // A Rejected Goods Form names the item; without one the whole IGI was rejected.
            $named = $rejected->get($line->igi_id);
            $isBad = $named
                ? $named->contains(fn ($row) => $key($row->item_description) === $key($line->description))
                : $igis[$line->igi_id]->status === 'rejected';
            $bad += $isBad ? 1 : 0;
        }
        $percent = fn (int $part, int $whole) => round($part / $whole * 100, 1);
        $quality = $total === 0
            ? self::result(null, 'No inspected goods yet')
            : self::result(self::score($percent($bad, $total), self::BAD_PERCENT), "{$bad} of {$total} received line(s) rejected");

        $checked = $lines->filter(fn ($line) => $line->compliant_ehs !== null);
        $failed = $checked->filter(fn ($line) => ! $line->compliant_ehs)->count();
        $ehs = $checked->isEmpty()
            ? self::result(null, 'No goods with an EHS check in the IGI')
            : self::result(self::score($percent($failed, $checked->count()), self::BAD_PERCENT), "{$failed} of {$checked->count()} inspected line(s) not EHS compliant");

        return [$quality, $ehs];
    }

    /** Against the cheapest offer of other vendors: same item, or same PRF for a whole-PRF quotation. */
    private static function price(Collection $quotes): array
    {
        $supplierId = $quotes->first()?->supplier_id;
        $over = collect();
        $names = $quotes->flatMap->items->pluck('description')->filter()->unique();
        $others = $names->isEmpty() ? collect() : ProcurementQuotationItem::query()
            ->join('procurement_quotations as q', 'q.id', '=', 'procurement_quotation_items.quotation_id')
            ->where('q.supplier_id', '!=', $supplierId)
            ->where('q.received_date', '>=', today()->subYear())
            ->whereIn('procurement_quotation_items.description', $names)
            ->where('procurement_quotation_items.unit_price', '>', 0)
            ->get(['procurement_quotation_items.description', 'procurement_quotation_items.unit', 'procurement_quotation_items.unit_price'])
            ->groupBy(fn ($row) => mb_strtolower($row->description . '|' . $row->unit));
        $wholePrf = ProcurementQuotation::whereIn('prf_id', $quotes->pluck('prf_id'))->where('supplier_id', '!=', $supplierId)
            ->whereDoesntHave('items')->where('price_before_vat', '>', 0)->get()->groupBy('prf_id');

        foreach ($quotes as $quote) {
            foreach ($quote->items as $item) {
                $best = $others->get(mb_strtolower($item->description . '|' . $item->unit))?->min('unit_price');
                if ($best && $item->unit_price > 0) {
                    $over->push(($item->unit_price / $best - 1) * 100);
                }
            }
            $best = $quote->items->isEmpty() ? $wholePrf->get($quote->prf_id)?->min('price_before_vat') : null;
            if ($best && $quote->price_before_vat > 0) {
                $over->push(($quote->price_before_vat / $best - 1) * 100);
            }
        }
        if ($over->isEmpty()) {
            return self::result(null, 'No other vendor offered the same item to compare with');
        }
        $average = round($over->avg(), 1);
        $words = $average > 0 ? "{$average}% above" : (abs($average) . '% below');

        return self::result(self::score($average, self::PRICE_OVER_PERCENT), "{$words} the cheapest other offer over {$over->count()} price(s)");
    }
}
