<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

// One row of the pre-system Excel Master List PR PO Control Sheet (read-only history).
class ProcurementMasterLegacyRow extends Model
{
    protected $fillable = ['row_no', 'data'];

    protected $casts = ['data' => 'array'];
}
