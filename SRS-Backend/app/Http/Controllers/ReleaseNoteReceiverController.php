<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\ReleaseNoteReceiver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class ReleaseNoteReceiverController extends Controller
{
    public function index(): JsonResponse
    {
        $receivers = ReleaseNoteReceiver::with('employee:id,name,position')
            ->orderBy('department')->orderBy('name')->get()
            ->map(fn ($receiver) => [
                'id' => $receiver->id,
                'department' => $receiver->department,
                'employee_id' => $receiver->employee_id,
                'name' => $receiver->employee?->name ?? $receiver->name,
                'title' => $receiver->employee?->position ?? $receiver->title,
            ]);

        return response()->json(['data' => $receivers]);
    }

    public function store(Request $request): JsonResponse
    {
        abort_unless($request->user()->isAdmin(), 403);
        $data = $request->validate([
            'department' => 'required|in:cm,pm,hm',
            'employee_id' => 'nullable|integer|exists:employees,id',
            'name' => 'required_without:employee_id|nullable|string|max:255',
            'title' => 'nullable|string|max:255',
        ]);

        if (!empty($data['employee_id'])) {
            $employee = Employee::findOrFail($data['employee_id']);
            if (ReleaseNoteReceiver::where('department', $data['department'])
                ->where('employee_id', $employee->id)->exists()) {
                throw ValidationException::withMessages(['employee_id' => 'This employee is already listed for this department.']);
            }
            $data['name'] = $employee->name;
            $data['title'] = $employee->position;
        } else {
            $data['name'] = trim($data['name']);
            if (ReleaseNoteReceiver::where('department', $data['department'])
                ->whereNull('employee_id')->where('name', $data['name'])->exists()) {
                throw ValidationException::withMessages(['name' => 'This name is already listed for this department.']);
            }
        }

        return response()->json(['data' => ReleaseNoteReceiver::create($data)], 201);
    }

    public function destroy(Request $request, ReleaseNoteReceiver $receiver): JsonResponse
    {
        abort_unless($request->user()->isAdmin(), 403);
        $receiver->delete();
        return response()->json(['ok' => true]);
    }
}
