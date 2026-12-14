#!/usr/bin/env python3
"""Read CPU package/core temp via MSI CPU_Engine_x64.dll + Driver_Engine (NTIO)."""
from __future__ import annotations

import ctypes
import json
import os
import sys
from pathlib import Path


def find_paths():
	app = Path(__file__).resolve().parents[2]
	dll = app / "CPU_Engine_x64.dll"
	msi = Path(r"C:\Program Files (x86)\MSI\MSI Center\Lib")
	driver = msi / "Driver_Engine_x64.dll"
	return app, dll, msi, driver


def read_temp() -> dict:
	app, dll, msi, driver_path = find_paths()
	if not dll.is_file():
		return {"ok": False, "error": f"Missing {dll}"}
	if not driver_path.is_file():
		return {"ok": False, "error": f"Missing MSI Driver_Engine at {driver_path}"}

	os.add_dll_directory(str(msi))
	os.add_dll_directory(str(app))
	sys_dir = msi / "SYS"
	if sys_dir.is_dir():
		os.add_dll_directory(str(sys_dir))
	os.environ["PATH"] = str(msi) + os.pathsep + str(sys_dir) + os.pathsep + os.environ.get("PATH", "")

	try:
		driver = ctypes.WinDLL(str(driver_path))
		cpu = ctypes.WinDLL(str(dll))
	except OSError as e:
		return {"ok": False, "error": f"DLL load failed: {e}"}

	driver.DriverInitialization.restype = ctypes.c_int
	driver.DriverInitialization.argtypes = []
	init_rc = int(driver.DriverInitialization())

	# Prefer pointer-out signatures used by many MSI engines
	temp = ctypes.c_int(-1)
	get = cpu.GetCPUCoreTemp
	candidates = []

	# int GetCPUCoreTemp(int* out)
	get.restype = ctypes.c_int
	get.argtypes = [ctypes.POINTER(ctypes.c_int)]
	try:
		rc = get(ctypes.byref(temp))
		candidates.append(("ptr", rc, temp.value))
	except OSError as e:
		candidates.append(("ptr", None, str(e)))

	# int GetCPUCoreTemp(int core, int* out)
	if temp.value < 0 or temp.value > 120:
		temp.value = -1
		get.argtypes = [ctypes.c_int, ctypes.POINTER(ctypes.c_int)]
		try:
			rc = get(0, ctypes.byref(temp))
			candidates.append(("core0_ptr", rc, temp.value))
		except OSError as e:
			candidates.append(("core0_ptr", None, str(e)))

	# int GetCPUCoreTemp(int core) -> temp
	if temp.value < 0 or temp.value > 120:
		get.argtypes = [ctypes.c_int]
		try:
			vals = []
			for i in range(8):
				vals.append(int(get(i)))
			candidates.append(("core_ret", vals, None))
			plausible = [v for v in vals if 1 <= v <= 120]
			if plausible:
				temp.value = max(plausible)
		except OSError as e:
			candidates.append(("core_ret", None, str(e)))

	# CPUInitialization then retry pointer form (some builds need it)
	if temp.value < 0 or temp.value > 120:
		try:
			cpu.CPUInitialization.restype = ctypes.c_int
			cpu.CPUInitialization.argtypes = []
			cpu_rc = int(cpu.CPUInitialization())
			candidates.append(("CPUInitialization", cpu_rc, None))
			get.argtypes = [ctypes.POINTER(ctypes.c_int)]
			temp.value = -1
			rc = get(ctypes.byref(temp))
			candidates.append(("ptr_after_init", rc, temp.value))
		except OSError as e:
			candidates.append(("CPUInitialization", None, str(e)))

	value = temp.value if 1 <= temp.value <= 120 else None
	# also accept from core_ret list
	if value is None:
		for name, a, b in candidates:
			if name == "core_ret" and isinstance(a, list):
				plausible = [v for v in a if 1 <= v <= 120]
				if plausible:
					value = int(max(plausible))

	return {
		"ok": value is not None,
		"cpuTemp": value,
		"driverInit": init_rc,
		"dll": str(dll),
		"candidates": candidates,
		"hint": None
		if value is not None
		else "NTIO access denied or wrong signature — run the host as Administrator",
	}


if __name__ == "__main__":
	print(json.dumps(read_temp()))
