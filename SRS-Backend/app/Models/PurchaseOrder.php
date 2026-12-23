<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PurchaseOrder extends Model
{
    protected $table = 'purchase_orders';

    protected $fillable = [
        'po_number',
        'prf_id',
        'created_by',
        'date',
        'category',
        'vendor',
        'tax',
        'withholding_tax',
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
        'date'            => 'date',
        'tax'             => 'float',
        'withholding_tax' => 'float',
        'withholding_tax_additive' => 'boolean',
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

    public function igi()
    {
        return $this->hasOne(IncomingGoodsInspection::class, 'po_id');
    }

    public function approvals()
    {
        return $this->hasMany(PurchaseOrderApproval::class, 'po_id')->orderBy('acted_at');
    }

    public function selectedQuotation()
    {
        return $this->belongsTo(ProcurementQuotation::class, 'selected_quotation_id');
    }

    public function budgetPlan()
    {
        return $this->belongsTo(ProcurementBudgetPlan::class, 'budget_plan_id');
    }

    /**
     * Next PO number: POF-EG1-{YEAR}-{SEQ4}.
     *
     * A cancelled PO gives its number back (it is renamed "<number>-VOID"),
     * so the lowest released number is used first; otherwise the highest
     * number in use + 1. Call inside a transaction: the rows are locked.
     */
    public static function generateNumber(?int $year = null): string
    {
        $year   = $year ?: (int) date('Y');
        $prefix = "POF-EG1-{$year}-";

        $numbers = static::where('po_number', 'like', $prefix . '%')
            ->lockForUpdate()
            ->pluck('po_number');

        $inUse = [];
        $released = [];
        foreach ($numbers as $number) {
            $tail = substr($number, strlen($prefix));
            if (ctype_digit($tail)) {
                $inUse[(int) $tail] = true;
            } elseif (preg_match('/^(\d+)-VOID(?:-\d+)?$/', $tail, $m)) {
                $released[] = (int) $m[1];
            }
        }

        $free = array_values(array_filter(array_unique($released), fn (int $seq) => !isset($inUse[$seq])));
        $next = $free ? min($free) : (($inUse ? max(array_keys($inUse)) : 0) + 1);

        return $prefix . str_pad((string) $next, 4, '0', STR_PAD_LEFT);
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
