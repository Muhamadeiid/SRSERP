<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class Prf extends Model
{
    use SoftDeletes;

    protected $table = 'prfs';

    protected $fillable = [
        'prf_number',
        'deleted_prf_number',
        'requested_by',
        'date',
        'delivery_location',
        'delivery_contact',
        'requester_phone',
        'requester_email',
        'material_category',
        'department',
        'notes',
        'notes_image',
        'notes_images',
        'status',
        'completed_at',
        'completed_by',
        'closed_at',
        'closed_by',
        'reapproval_return_status',
        'igi_confirmed_at',
        'igi_confirmed_by',
        'reschedule_date',
        'reschedule_reason',
        'rescheduled_by',
        'rescheduled_at',
        'rescheduled_from_id',
        'deleted_by',
    ];

    protected $casts = [
        'date'              => 'date',
        'material_category' => 'array',
        'notes_images'      => 'array',
        'completed_at'      => 'datetime',
        'closed_at'         => 'datetime',
        'igi_confirmed_at'  => 'datetime',
        'reschedule_date'   => 'date:Y-m-d',
        'rescheduled_at'    => 'datetime',
    ];

    public function completer()
    {
        return $this->belongsTo(User::class, 'completed_by');
    }

    public function closer()
    {
        return $this->belongsTo(User::class, 'closed_by');
    }

    public function igiConfirmer()
    {
        return $this->belongsTo(User::class, 'igi_confirmed_by');
    }

    public function rescheduler()
    {
        return $this->belongsTo(User::class, 'rescheduled_by');
    }

    /** The PRF this one was resubmitted from, after a reschedule. */
    public function rescheduledFrom()
    {
        return $this->belongsTo(Prf::class, 'rescheduled_from_id');
    }

    /** The new PRF submitted again after this one was rescheduled. */
    public function resubmission()
    {
        return $this->hasOne(Prf::class, 'rescheduled_from_id');
    }

    public function requester()
    {
        return $this->belongsTo(User::class, 'requested_by');
    }

    public function items()
    {
        return $this->hasMany(PrfItem::class)->orderBy('sn');
    }

    public function approvals()
    {
        return $this->hasMany(PrfApproval::class)->orderBy('id');
    }

    /** The live PO of a whole-PRF order; a cancelled PO frees the PRF for a new one. */
    public function purchaseOrder()
    {
        return $this->hasOne(PurchaseOrder::class, 'prf_id')->where('status', '!=', 'cancelled');
    }

    /** A PRF split across several quotations has one PO per quotation. */
    public function purchaseOrders()
    {
        return $this->hasMany(PurchaseOrder::class, 'prf_id')->orderBy('id');
    }

    public function activities()
    {
        return $this->hasMany(PrfActivity::class)->orderByDesc('created_at');
    }

    public function approvalFor(string $role): ?PrfApproval
    {
        return $this->approvals
            ->where('role', $role)
            ->where('action', 'approved')
            ->sortByDesc('acted_at')
            ->first();
    }

    /**
     * Generate the next PRF number for the given year.
     * Format: PRF-EG1-{YEAR}-{SEQ4}
     *
     * Rejected / cancelled PRFs have their numbers suffixed with "-VOID"
     * so they don't consume a sequence slot. This method excludes VOID
     * numbers from the sequence and loops until a free number is found.
     */
    public static function generateNumber(?int $year = null): string
    {
        $year   = $year ?: (int) date('Y');
        $prefix = "PRF-EG1-{$year}-";

        // Use the highest numeric sequence, not the latest row. A manually
        // entered 0123 therefore makes the next automatic number 0124.
        $highest = static::where('prf_number', 'like', $prefix . '%')
            ->where('prf_number', 'not like', '%-VOID')
            ->pluck('prf_number')
            ->map(fn (string $number) => substr($number, strlen($prefix)))
            ->filter(fn (string $tail) => ctype_digit($tail))
            ->map(fn (string $tail) => (int) $tail)
            ->max();

        $next = ($highest ?? 0) + 1;

        // Skip any number already taken (e.g. by a VOID PRF that was manually overridden)
        do {
            $candidate = $prefix . str_pad((string) $next, 4, '0', STR_PAD_LEFT);
            if (! static::where('prf_number', $candidate)->exists()) {
                break;
            }
            $next++;
        } while (true);

        return $candidate;
    }
}
