<?php

namespace App\Services;

/**
 * PRF, PO and IGI numbers: PRF-EG1-0225-2026 / POF-EG1-0001-2026 / IGI-EG1-0001-2026
 * (sequence, then year; decision of 2026-12-28). The older year-first form
 * (PRF-EG1-2026-0225) is still understood when somebody types it.
 */
class TrackingNumber
{
    public static function format(string $type, int $sequence, int $year): string
    {
        return sprintf('%s-EG1-%04d-%04d', $type, $sequence, $year);
    }

    /** @return array{type: string, sequence: int, year: int, suffix: string}|null */
    public static function parse(?string $number, ?int $year = null): ?array
    {
        if (! preg_match('/^(PRF|POF|IGI)-EG1-(\d+)-(\d+)(-VOID(?:-\d+)?)?$/i', trim((string) $number), $m)) {
            return null;
        }
        $isYear = fn (string $part) => preg_match('/^20\d\d$/', $part) === 1;
        if ($year !== null && (int) $m[3] !== $year && (int) $m[2] === $year) {
            [$sequence, $year] = [$m[3], $m[2]];
        } elseif ($isYear($m[3])) {
            [$sequence, $year] = [$m[2], $m[3]];
        } elseif ($isYear($m[2])) {
            [$year, $sequence] = [$m[2], $m[3]];
        } else {
            return null;
        }

        return ['type' => strtoupper($m[1]), 'sequence' => (int) $sequence, 'year' => (int) $year, 'suffix' => strtoupper($m[4] ?? '')];
    }

    /** The number in the current form; anything that is not one of these numbers comes back trimmed. */
    public static function normalize(?string $number): string
    {
        $p = self::parse($number);

        return $p ? self::format($p['type'], $p['sequence'], $p['year']) . $p['suffix'] : trim((string) $number);
    }
}
