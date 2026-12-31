<?php

namespace Tests\Feature;

use App\Models\Employee;
use App\Models\LeaveBalance;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Tests\TestCase;

class LeaveBalanceIsolationTest extends TestCase
{
    use DatabaseTransactions;

    public function test_updating_one_employee_balance_does_not_change_another_employee(): void
    {
        $hr = User::create([
            'is_active' => true,
            'name' => 'HR Officer',
            'email' => 'balance-isolation@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'hr',
        ]);
        $first = Employee::create([
            'name' => 'First Employee',
            'position' => 'Technician',
            'department' => 'CM',
            'status' => 'on_site', 'work_location' => 'Depot',
        ]);
        $second = Employee::create([
            'name' => 'Second Employee',
            'position' => 'Technician',
            'department' => 'CM',
            'status' => 'on_site', 'work_location' => 'Depot',
        ]);
        LeaveBalance::create([
            'employee_id' => $first->id,
            'annual' => 21,
            'annual_remaining' => 21,
            'casual' => 7,
            'casual_remaining' => 7,
            'sick' => 90,
            'early' => 0,
        ]);
        LeaveBalance::create([
            'employee_id' => $second->id,
            'annual' => 21,
            'annual_remaining' => 16,
            'casual' => 7,
            'casual_remaining' => 5,
            'sick' => 90,
            'early' => 0,
        ]);

        $this->actingAs($hr, 'sanctum')
            ->putJson("/api/employees/{$first->id}/leave-balance", [
                'annual' => 21,
                'annual_remaining' => 11,
                'casual' => 7,
                'casual_remaining' => 2,
            ])
            ->assertOk()
            ->assertJsonPath('data.employee_id', $first->id);

        $this->assertDatabaseHas('leave_balances', [
            'employee_id' => $first->id,
            'annual_remaining' => 11,
            'casual_remaining' => 2,
        ]);
        $this->assertDatabaseHas('leave_balances', [
            'employee_id' => $second->id,
            'annual_remaining' => 16,
            'casual_remaining' => 5,
        ]);
    }

    public function test_leave_balance_only_accepts_quarter_day_increments(): void
    {
        $hr = User::create([
            'is_active' => true,
            'name' => 'HR Quarter Validator',
            'email' => 'balance-quarter@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'hr',
        ]);
        $employee = Employee::create([
            'name' => 'Quarter Balance Employee',
            'position' => 'Technician',
            'department' => 'CM',
            'status' => 'on_site', 'work_location' => 'Depot',
        ]);

        $this->actingAs($hr, 'sanctum')
            ->putJson("/api/employees/{$employee->id}/leave-balance", [
                'annual' => 15,
                'annual_remaining' => 1.18,
                'casual' => 7,
                'casual_remaining' => 4,
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('annual_remaining');

        $this->actingAs($hr, 'sanctum')
            ->putJson("/api/employees/{$employee->id}/leave-balance", [
                'annual' => 15,
                'annual_remaining' => 1.25,
                'casual' => 7,
                'casual_remaining' => 4,
            ])
            ->assertOk();
    }
}
