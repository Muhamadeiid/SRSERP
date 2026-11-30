<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\LeaveBalance;
use App\Models\LeaveRequest;
use App\Models\SystemSetting;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use App\Services\LeaveDeductionService;
use App\Services\LeaveYearService;
use Illuminate\Support\Facades\DB;

class LeaveBalanceController extends Controller
{
    public function __construct(
        private LeaveDeductionService $deductions,
        private LeaveYearService $leaveYears
    )
    {
    }

    // ── Build a rich response with effective remainings ──────────────
    private function openCommitments(int $employeeId): array
    {
        $rows = LeaveRequest::query()
            ->where('type', 'lrf')
            ->where('employee_id', $employeeId)
            ->whereNull('balance_deducted_at')
            ->where(function ($query) {
                $query->where('company_paid', false)->orWhereNull('company_paid');
            })
            ->whereIn('status', ['pending', 'manager_approved', 'hr_approved', 'approved', 'cancellation_pending', 'amendment_pending'])
            ->whereIn('leave_type', ['annual', 'casual', 'sick', 'early'])
            ->where('days', '>', 0)
            ->where(function ($q) {
                $q->where('paid', true)->orWhereNull('paid');
            })
            ->selectRaw('leave_type, SUM(days) as days')
            ->groupBy('leave_type')
            ->pluck('days', 'leave_type');

        return [
            'annual' => (float) ($rows['annual'] ?? 0),
            'casual' => (float) ($rows['casual'] ?? 0),
            'sick'   => (float) ($rows['sick'] ?? 0),
            'early'  => (float) ($rows['early'] ?? 0),
        ];
    }

    private function enriched(LeaveBalance $balance): array
    {
        $reserved = $this->openCommitments((int) $balance->employee_id);

        $annualBase = $balance->getEffectiveRemaining('annual');
        $casualBase = $balance->getEffectiveRemaining('casual');
        $sickBase   = $balance->getEffectiveRemaining('sick');

        $annualCommitted = $reserved['annual'] + $reserved['casual'] + $reserved['early'];
        $annualEff = max(0, $annualBase - $annualCommitted);
        $casualEff = min(
            $annualEff,
            max(0, $casualBase - $reserved['casual'])
        );
        $sickEff   = max(0, $sickBase - $reserved['sick']);
        $earlyEff  = $annualEff;

        return array_merge($balance->toArray(), [
            // Effective (usable) remainings
            'annual_remaining_effective' => $annualEff,
            'casual_remaining_effective' => $casualEff,
            'sick_remaining_effective'   => $sickEff,
            'early_remaining_effective'  => $earlyEff,
            'reserved_annual_days'       => $reserved['annual'],
            'reserved_casual_days'       => $reserved['casual'],
            'reserved_sick_days'         => $reserved['sick'],
            'reserved_early_days'        => $reserved['early'],
            // Annual pool = the annual total (casual is a sub-limit drawn from this pool)
            'annual_pool_remaining'      => $annualEff,
            'annual_pool_total'          => $balance->annual ?? 21,
        ]);
    }

    // GET /employees/{employee}/leave-balance
    public function show(Employee $employee): JsonResponse
    {
        $user = auth()->user();
        $isAssignedManager = (int) $employee->user_manager_id === (int) $user->id;
        $isEmployeeManager = $employee->direct_manager_id
            && Employee::whereKey($employee->direct_manager_id)
                ->where('user_id', $user->id)
                ->exists();

        if (!$user->isHR() && !$isAssignedManager && !$isEmployeeManager) {
            return response()->json([
                'success' => false,
                'message' => 'Leave balances are confidential and only available to authorized approvers.',
            ], 403);
        }

        return response()->json(['success' => true, 'data' => $this->enriched($this->balanceFor($employee))]);
    }

    // GET /my/leave-balance — the signed-in user's own remaining days, when
    // the account is linked to an employee. Only totals and remainings: the
    // full breakdown stays with HR and approvers.
    public function mine(): JsonResponse
    {
        $employee = Employee::where('user_id', auth()->id())->first();
        if (!$employee) {
            return response()->json(['success' => true, 'data' => null]);
        }

        return response()->json(['success' => true, 'data' => $this->summary($employee)]);
    }

    // GET /ccp/leave-balances — remaining days of the team a CCP manages
    // (CM Intervention and Mainline). Same totals and remainings as an
    // employee sees for themselves; the full breakdown stays with HR.
    public function ccpTeam(): JsonResponse
    {
        abort_unless(auth()->user()?->role === 'ccp', 403, 'CCP access only.');

        $employees = Employee::active()->ccpTeam()->orderBy('name')
            ->get(['id', 'name', 'arabic_name', 'ibs_code', 'position', 'department', 'work_location']);

        return response()->json(['success' => true, 'data' => $employees->map(fn (Employee $employee) => [
            'id' => $employee->id,
            'name' => $employee->name,
            'arabic_name' => $employee->arabic_name,
            'ibs_code' => $employee->ibs_code,
            'position' => $employee->position,
            'department' => $employee->department,
            'work_location' => $employee->work_location,
            'balance' => $this->summary($employee),
        ])->values()]);
    }

    /** Totals and usable remainings only (requests waiting for approval already taken off). */
    private function summary(Employee $employee): array
    {
        $balance = $this->enriched($this->balanceFor($employee));

        return [
            'annual_total'     => (float) ($balance['annual'] ?? 0),
            'annual_remaining' => (float) $balance['annual_remaining_effective'],
            'casual_total'     => (float) ($balance['casual'] ?? 0),
            'casual_remaining' => (float) $balance['casual_remaining_effective'],
            'sick_total'       => (float) ($balance['sick'] ?? 0),
            'sick_remaining'   => (float) $balance['sick_remaining_effective'],
            'pending_days'     => (float) ($balance['reserved_annual_days'] + $balance['reserved_casual_days'] + $balance['reserved_early_days']),
        ];
    }

    private function balanceFor(Employee $employee): LeaveBalance
    {
        $this->deductions->processDue($employee->id);
        $this->leaveYears->refreshDue($employee->id);

        $settings = SystemSetting::whereIn('key', ['default_annual_days','default_casual_days','default_sick_days'])
            ->pluck('value', 'key');

        return LeaveBalance::firstOrCreate(
            ['employee_id' => $employee->id],
            [
                'annual' => (int) ($settings['default_annual_days'] ?? 21),
                'casual' => (int) ($settings['default_casual_days'] ?? 7),
                'sick'   => (int) ($settings['default_sick_days']   ?? 90),
                'early'  => 0,
                'leave_cycle_started_on' => $this->leaveYears->currentCycleStart()->toDateString(),
            ]
        );
    }

    // PUT /employees/{employee}/leave-balance  (HR/admin/depot_manager only)
    public function update(Request $request, Employee $employee): JsonResponse
    {
        $user = auth()->user();
        if (!in_array($user->role, ['admin', 'depot_manager', 'hr'])) {
            return response()->json(['success' => false, 'message' => 'Unauthorized'], 403);
        }

        $v = $request->validate([
            'annual' => 'nullable|numeric|in:15,21,30',
            'casual' => 'nullable|numeric|min:0|max:365|multiple_of:0.25',
            'sick'   => 'nullable|numeric|min:0|max:365',
            'early'  => 'nullable|numeric|min:0|max:365',
            'annual_remaining' => 'nullable|numeric|min:0|max:365|multiple_of:0.25',
            'casual_remaining' => 'nullable|numeric|min:0|max:365|multiple_of:0.25',
        ]);

        $balance = DB::transaction(function () use ($employee, $v) {
            $balance = LeaveBalance::where('employee_id', $employee->id)
                ->lockForUpdate()
                ->first() ?? new LeaveBalance(['employee_id' => $employee->id]);

            foreach (['annual', 'casual', 'sick', 'early'] as $type) {
                if (!array_key_exists($type, $v) || $v[$type] === null) {
                    continue;
                }

                $oldTotal = (float) ($balance->{$type} ?? $v[$type]);
                $oldRemaining = $balance->{$type . '_remaining'};
                $newTotal = (float) $v[$type];

                $balance->{$type} = $newTotal;
                if ($oldRemaining !== null) {
                    $used = max(0, $oldTotal - (float) $oldRemaining);
                    $balance->{$type . '_remaining'} = max(0, $newTotal - $used);
                }
            }

            foreach (['annual', 'casual'] as $type) {
                $remainingKey = $type . '_remaining';
                if (!array_key_exists($remainingKey, $v) || $v[$remainingKey] === null) {
                    continue;
                }

                $total = (float) ($balance->{$type} ?? 0);
                if ((float) $v[$remainingKey] > $total) {
                    throw \Illuminate\Validation\ValidationException::withMessages([
                        $remainingKey => ucfirst($type) . ' current remaining cannot be greater than its total entitlement.',
                    ]);
                }
                $balance->{$remainingKey} = (float) $v[$remainingKey];
            }

            $balance->save();
            return $balance->fresh();
        });

        return response()->json(['success' => true, 'data' => $this->enriched($balance)]);
    }
}
