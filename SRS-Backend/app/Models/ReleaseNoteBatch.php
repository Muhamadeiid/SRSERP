<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ReleaseNoteBatch extends Model
{
    protected $fillable = [
        'release_note_id', 'batch_no', 'status', 'requested_by', 'approved_by', 'approved_at',
        'released_by', 'released_at', 'rejected_by', 'rejected_at', 'remark',
    ];

    protected $casts = [
        'approved_at' => 'datetime', 'released_at' => 'datetime', 'rejected_at' => 'datetime',
    ];

    public function items()
    {
        return $this->hasMany(ReleaseNoteItem::class, 'release_note_batch_id')->orderBy('no');
    }

    public function approver()
    {
        return $this->belongsTo(User::class, 'approved_by');
    }
}
