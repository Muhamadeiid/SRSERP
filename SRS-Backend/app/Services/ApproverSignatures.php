<?php

namespace App\Services;

use App\Models\Employee;
use Illuminate\Support\Collection;

/**
 * A signature can be saved on the user account (by its owner) or on the linked
 * employee record (by HR). Printed forms use the account one, and fall back to
 * the employee record so they show the e-signature instead of just the name.
 */
class ApproverSignatures
{
    public static function fill(Collection $people): void
    {
        $people = $people->filter();
        $missing = $people->filter(fn ($person) => empty($person->e_signature))->pluck('id')->unique();
        if ($missing->isEmpty()) {
            return;
        }

        $signatures = Employee::whereIn('user_id', $missing)
            ->whereNotNull('e_signature')
            ->where('e_signature', '!=', '')
            ->pluck('e_signature', 'user_id');
        $people->each(function ($person) use ($signatures) {
            if (empty($person->e_signature) && isset($signatures[$person->id])) {
                $person->setAttribute('e_signature', $signatures[$person->id]);
            }
        });
    }
}
