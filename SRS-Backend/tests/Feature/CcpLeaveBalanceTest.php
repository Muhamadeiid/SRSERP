<?php

namespace Tests\Feature;

use App\Models\Employee;
use App\Models\LeaveBalance;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class CcpLeaveBalanceTest extends TestCase
{
    use DatabaseTransactions;

    public function test_ccp_sees_the_remaining_days_of_its_team_only(): void
    {
        $intervention = $this->employee('cm_intervention', 'Tura', 12.5, 3);
        $mainline = $this->employee('pm', 'Mainline', 20, 7);
        $outside = $this->employee('hr', 'Kozzika', 5, 1);

        Sanctum::actingAs($this->user('ccp'));
        $rows = collect($this->getJson('/api/ccp/leave-balances')->assertOk()->json('data'))->keyBy('id');

        $this->assertTrue($rows->has($intervention->id));
        $this->assertTrue($rows->has($mainline->id));
        $this->assertFalse($rows->has($outside->id));
        $this->assertEquals(12.5, $rows[$intervention->id]['balance']['annual_remaining']);
        $this->assertEquals(3, $rows[$intervention->id]['balance']['casual_remaining']);
        $this->assertEquals(21, $rows[$intervention->id]['balance']['annual_total']);
        // Totals and remainings only, never the HR breakdown
        $this->assertArrayNotHasKey('reserved_annual_days', $rows[$intervention->id]['balance']);
    }

    public function test_other_roles_cannot_list_team_balances(): void
    {
        foreach (['staff', 'hr', 'manager'] as $role) {
            Sanctum::actingAs($this->user($role));
            $this->getJson('/api/ccp/leave-balances')->assertForbidden();
        }
    }

    private function employee(string $department, string $location, float $annualRemaining, float $casualRemaining): Employee
    {
        $suffix = Str::lower(Str::random(8));
        $employee = Employee::create([
            'ibs_code' => 'CCPB-' . $suffix,
            'name' => 'Team Employee ' . $suffix,
            'position' => 'Technician',
            'department' => $department,
            'work_location' => $location,
            'status' => 'on_site',
        ]);
        LeaveBalance::create([
            'employee_id' => $employee->id,
            'annual' => 21, 'annual_remaining' => $annualRemaining,
            'casual' => 7, 'casual_remaining' => $casualRemaining,
            'sick' => 90, 'early' => 0,
        ]);

        return $employee;
    }

    private function user(string $role): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'name' => ucfirst($role) . ' Balance ' . $suffix,
            'email' => "ccp-balance-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'),
            'role' => $role,
            'department' => 'cm_intervention',
            'is_active' => true,
        ]);
    }
}
