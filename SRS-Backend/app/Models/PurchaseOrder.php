<?php

namespace App\Models;

use App\Services\TrackingNumber;
use Illuminate\Database\Eloquent\Model;

class PurchaseOrder extends Model
{
    protected $table = 'purchase_orders';
    protected $hidden = ['delivery_batches'];

    protected $fillable = [
        'po_number',
        'prf_id',
        'created_by',
        'date',
        'category',
        'vendor',
        'supplier_id',
        'vendor_address',
        'vendor_contact',
        'vendor_phone_email',
        'tax',
        'vat_rate',
        'withholding_tax',
        'withholding_type',
        'withholding_rate',
        'withholding_tax_additive',
        'delivery_terms',
        'delivery_period',
        'payment_terms',
        'receipt_location',
        'comments',
        'status',
        'approval_status',
        'sole_supplier',
        'sole_supplier_justification',
        'direct_order',
        'direct_order_reason',
        'budget_plan_id',
        'selected_quotation_id',
        'payment_status',
        'payment_method',
        'payment_reference',
        'paid_at',
        'dispatched_at',
        'dispatched_to',
        'dispatch_reference',
    ];

    protected $casts = [
        'delivery_batches' => 'array',
        'date'            => 'date',
        'tax'             => 'float',
        'withholding_tax' => 'float',
        'withholding_tax_additive' => 'boolean',
        'vat_rate'        => 'float',
        'withholding_rate' => 'float',
        'sole_supplier'    => 'boolean',
        'direct_order'     => 'boolean',
        'paid_at'         => 'datetime',
        'dispatched_at'   => 'datetime',
    ];

    public function prf()
    {
        return $this->belongsTo(Prf::class);
    }

    public function creator()
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function items()
    {
        return $this->hasMany(PurchaseOrderItem::class, 'po_id')->orderBy('no');
    }

    // A PO can be delivered in parts: one IGI per delivery. igi() is the latest one.
    public function igis()
    {
        return $this->hasMany(IncomingGoodsInspection::class, 'po_id')->orderBy('id');
    }

    public function igi()
    {
        return $this->hasOne(IncomingGoodsInspection::class, 'po_id')->orderByDesc('id');
    }

    /**
     * Quantity already received per PO item, from every IGI of this PO that
     * was not rejected (optionally leaving one IGI out, e.g. the one being edited).
     *
     * @return array<int, float> po_item_id => qty
     */
    public function receivedQtyByItem(?int $exceptIgiId = null): array
    {
        return IgiItem::query()
            ->join('incoming_goods_inspections as g', 'g.id', '=', 'igi_items.igi_id')
            ->where('g.po_id', $this->id)
            ->where('g.status', '!=', 'rejected')
            ->when($exceptIgiId, fn ($q) => $q->where('g.id', '!=', $exceptIgiId))
            ->whereNotNull('igi_items.po_item_id')
            ->groupBy('igi_items.po_item_id')
            ->selectRaw('igi_items.po_item_id, SUM(COALESCE(igi_items.qty_received, 0)) as qty')
            ->pluck('qty', 'po_item_id')
            ->map(fn ($q) => (float) $q)
            ->all();
    }

    /** Remaining quantity per PO item (never below zero). */
    public function remainingQtyByItem(?int $exceptIgiId = null): array
    {
        $received = $this->receivedQtyByItem($exceptIgiId);
        $items = $this->relationLoaded('items') ? $this->items : $this->items()->get();
        return $items->mapWithKeys(fn ($it) => [$it->id => max(0, (float) $it->qty - ($received[$it->id] ?? 0))])->all();
    }

    public function approvals()
    {
        return $this->hasMany(PurchaseOrderApproval::class, 'po_id')->orderBy('acted_at');
    }

    public function selectedQuotation()
    {
        return $this->belongsTo(ProcurementQuotation::class, 'selected_quotation_id');
    }

    public function supplier()
    {
        return $this->belongsTo(ProcurementSupplier::class, 'supplier_id');
    }

    public function budgetPlan()
    {
        return $this->belongsTo(ProcurementBudgetPlan::class, 'budget_plan_id');
    }

    /** Vendor details printed on a PO: what the quotation says, else the vendor record. */
    public static function vendorDetails(?ProcurementQuotation $quote, ?ProcurementSupplier $supplier): array
    {
        $phoneEmail = collect([
            $quote?->supplier_phone ?: $supplier?->contact_number,
            $quote?->supplier_email ?: $supplier?->phone_email,
        ])->map(fn ($v) => trim((string) $v))->filter()->unique()->implode(' · ');

        return [
            'vendor_address' => $quote?->supplier_address ?: $supplier?->company_address,
            'vendor_contact' => $quote?->supplier_contact ?: $supplier?->interface_person,
            'vendor_phone_email' => $phoneEmail !== '' ? mb_substr($phoneEmail, 0, 255) : null,
        ];
    }

    /** VAT added to every PO; it cannot be switched off (2026-12-31). */
    public const VAT_RATE = 14;

    /** Egyptian withholding tax (deducted from the subtotal before VAT). */
    public const WITHHOLDING_RATES = [
        'none'     => 0,
        'supplies' => 1,
        'services' => 3,
    ];

    /**
     * VAT and withholding amounts from the item subtotal.
     * Returns [tax, withholding_tax] rounded to 2 decimals.
     */
    public static function taxAmounts(float $subtotal, float $vatRate, string $withholdingType): array
    {
        $whtRate = self::WITHHOLDING_RATES[$withholdingType] ?? 0;

        return [round($subtotal * $vatRate / 100, 2), round($subtotal * $whtRate / 100, 2)];
    }

    /** Recompute the stored amounts of a PO that uses the rate choices. */
    public function refreshTaxAmounts(): void
    {
        if ($this->vat_rate === null) {
            return;
        }
        [$tax, $withholding] = self::taxAmounts(
            (float) $this->items()->sum('total'),
            (float) $this->vat_rate,
            $this->withholding_type ?: 'none',
        );
        $this->update(['tax' => $tax, 'withholding_tax' => $withholding, 'withholding_tax_additive' => false]);
    }

    /** Name used in messages: a PO has no number before its last approval. */
    public function label(): string
    {
        return $this->po_number
            ? "PO {$this->po_number}"
            : 'The PO for ' . ($this->prf?->prf_number ?: "PRF #{$this->prf_id}");
    }

    /**
     * Next PO number: POF-EG1-{SEQ4}-{YEAR}, given at the last approval.
     *
     * It follows the last approved PO (2026-12-31) and skips a number another
     * PO already holds. A cancelled PO gives its number back (it is renamed
     * "<number>-VOID"), so a lower released number is used first.
     * Call inside a transaction: the rows are locked.
     */
    public static function generateNumber(?int $year = null): string
    {
        $year   = $year ?: (int) date('Y');

        $rows = static::where(fn ($query) => $query
            ->where('po_number', 'like', "POF-EG1-%-{$year}%")
            ->orWhere('po_number', 'like', "POF-EG1-{$year}-%"))
            ->lockForUpdate()
            ->get(['id', 'po_number', 'status', 'approval_status']);

        $inUse = [];
        $released = [];
        $lastApproved = 0;
        foreach ($rows as $row) {
            $parts = TrackingNumber::parse($row->po_number, $year);
            if (! $parts || $parts['year'] !== $year) {
                continue;
            }
            if ($parts['suffix'] !== '') {
                $released[] = $parts['sequence'];
                continue;
            }
            $inUse[$parts['sequence']] = true;
            if ($row->approval_status === 'approved' || in_array($row->status, ['issued', 'received', 'completed'], true)) {
                $lastApproved = max($lastApproved, $parts['sequence']);
            }
        }

        $next = $lastApproved + 1;
        while (isset($inUse[$next])) {
            $next++;
        }
        foreach ($released as $sequence) {
            if (! isset($inUse[$sequence])) {
                $next = min($next, $sequence);
            }
        }

        return TrackingNumber::format('POF', $next, $year);
    }

    /** The number a cancelled PO keeps, freeing its own number for reuse. */
    public static function voidNumber(string $number, int $id): string
    {
        $base = preg_replace('/-VOID(?:-\d+)?$/', '', $number);
        $void = "{$base}-VOID";

        return static::where('po_number', $void)->where('id', '!=', $id)->exists()
            ? "{$void}-{$id}"
            : $void;
    }
}
