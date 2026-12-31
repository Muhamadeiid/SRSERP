<?php

namespace App\Services;

use Carbon\CarbonInterface;
use Illuminate\Support\Collection;

class ProcurementSopPolicy
{
    /** Transactions (POs received) before a vendor's first evaluation; then every 6 months. */
    public const FIRST_EVALUATION_AFTER = 3;
    /** The next evaluation can be saved, and Procurement is reminded, this long before it is due. */
    public const EVALUATION_OPENS_DAYS_BEFORE = 7;

    public static function directOrderCategoryAllowed(?string $category, array $allowedCategories): bool
    {
        $category = mb_strtolower(trim((string) $category));
        if ($category === '') return false;

        foreach ($allowedCategories as $allowed) {
            $allowed = mb_strtolower(trim((string) $allowed));
            $isShortCode = mb_strlen($allowed) <= 4 && !str_contains($allowed, ' ');
            if ($allowed !== '' && ($category === $allowed || (!$isShortCode && str_contains($category, $allowed)))) {
                return true;
            }
        }

        return false;
    }

    public static function vendorEvaluationOutcome(float $percentage, ?float $previousPercentage = null): string
    {
        if ($percentage >= 70) return 'approved';
        if ($percentage < 65 && $previousPercentage !== null && $previousPercentage < 65) return 'suspended';
        return 're_evaluation';
    }

    public static function distinctSupplierCount(Collection $quotations): int
    {
        return $quotations->pluck('supplier_id')->filter()->unique()->count();
    }

    public static function quotationCanBeSelected(bool $technicalCompliant, bool $ehsCompliant, ?CarbonInterface $expiryDate): bool
    {
        return $technicalCompliant && $ehsCompliant && (!$expiryDate || !$expiryDate->isBefore(today()));
    }
}
