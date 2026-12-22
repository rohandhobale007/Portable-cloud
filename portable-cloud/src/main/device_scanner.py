import ctypes
from ctypes import wintypes
import json
import os
import platform
import string


def is_removable_or_external_usb(letter, kernel32):
    root = f"{letter}:\\"
    drive_type = kernel32.GetDriveTypeW(ctypes.c_wchar_p(root))
    # 2 is DRIVE_REMOVABLE (USB flash drive, SD card, thumb drive)
    if drive_type == 2:
        return True, True

    # 3 is DRIVE_FIXED (Internal SSD/HDD partition or External USB HDD/SSD)
    if drive_type == 3:
        # Query device property descriptor to see if BusType is USB (7)
        h = kernel32.CreateFileW(f"\\\\.\\{letter}:", 0, 3, None, 3, 0, None)
        if h is None or h == ctypes.c_void_p(-1).value:
            return False, False
        try:
            class StoragePropertyQuery(ctypes.Structure):
                _fields_ = [
                    ("PropertyId", wintypes.DWORD),
                    ("QueryType", wintypes.DWORD),
                    ("AdditionalParameters", wintypes.BYTE * 1),
                ]

            class StorageDeviceDescriptor(ctypes.Structure):
                _fields_ = [
                    ("Version", wintypes.DWORD),
                    ("Size", wintypes.DWORD),
                    ("DeviceType", wintypes.BYTE),
                    ("DeviceTypeModifier", wintypes.BYTE),
                    ("RemovableMedia", wintypes.BOOLEAN),
                    ("CommandQueueing", wintypes.BOOLEAN),
                    ("VendorIdOffset", wintypes.DWORD),
                    ("ProductIdOffset", wintypes.DWORD),
                    ("ProductRevisionOffset", wintypes.DWORD),
                    ("SerialNumberOffset", wintypes.DWORD),
                    ("BusType", wintypes.DWORD),
                ]

            query = StoragePropertyQuery(0, 0, (0,))
            # The descriptor contains variable-length vendor and product strings.
            buffer = ctypes.create_string_buffer(4096)
            ret = wintypes.DWORD()
            IOCTL_STORAGE_QUERY_PROPERTY = 0x002D1400
            ok = kernel32.DeviceIoControl(
                h,
                IOCTL_STORAGE_QUERY_PROPERTY,
                ctypes.byref(query),
                ctypes.sizeof(query),
                buffer,
                ctypes.sizeof(buffer),
                ctypes.byref(ret),
                None,
            )
            if ok and ret.value >= ctypes.sizeof(StorageDeviceDescriptor):
                desc = StorageDeviceDescriptor.from_buffer(buffer)
                # BusType 7 is BusTypeUsb. RemovableMedia is True if removable.
                # Exclude internal NVMe (17), SATA (11), ATA (3), SCSI (1)
                is_usb = desc.BusType == 7
                is_removable_media = bool(desc.RemovableMedia)
                if is_usb or is_removable_media:
                    return True, True
        finally:
            kernel32.CloseHandle(h)

    return False, False


def windows_drives():
    kernel32 = ctypes.windll.kernel32
    # Windows handles are pointer-sized, including on 64-bit Python.
    kernel32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    kernel32.CreateFileW.restype = wintypes.HANDLE
    kernel32.DeviceIoControl.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    drive_mask = kernel32.GetLogicalDrives()
    get_volume_info = kernel32.GetVolumeInformationW
    system_drive = os.environ.get("SystemDrive", "C:").upper()
    devices = []

    for index, letter in enumerate(string.ascii_uppercase):
        if not drive_mask & (1 << index):
            continue
        root = f"{letter}:\\"
        if root[:2].upper() == system_drive:
            continue

        is_valid, is_removable = is_removable_or_external_usb(letter, kernel32)
        if not is_valid:
            # Exclude internal laptop drives
            continue

        label = ctypes.create_unicode_buffer(261)
        filesystem = ctypes.create_unicode_buffer(261)
        serial = ctypes.c_ulong()
        max_component = ctypes.c_ulong()
        flags = ctypes.c_ulong()
        get_volume_info(
            ctypes.c_wchar_p(root),
            label,
            len(label),
            ctypes.byref(serial),
            ctypes.byref(max_component),
            ctypes.byref(flags),
            filesystem,
            len(filesystem),
        )
        devices.append({
            "path": root,
            "name": label.value.strip() or f"{letter}: Drive",
            "removable": is_removable,
            "serial": f"{serial.value:08X}" if serial.value else "",
            "filesystem": filesystem.value.strip(),
        })
    return devices


def mounted_devices():
    system = platform.system()
    if system == "Windows":
        return windows_drives()

    if system == "Darwin":
        base = "/Volumes"
        excluded = {"Macintosh HD", "Macintosh HD - Data"}
        try:
            return [
                {"path": os.path.join(base, name), "name": name, "removable": True}
                for name in os.listdir(base)
                if name not in excluded and os.path.isdir(os.path.join(base, name))
            ]
        except OSError:
            return []

    devices = {}
    try:
        with open("/proc/self/mounts", "r", encoding="utf-8") as mounts:
            for line in mounts:
                fields = line.split()
                if len(fields) < 2:
                    continue
                mount_path = fields[1].replace("\\040", " ")
                if not mount_path.startswith(("/media/", "/mnt/", "/run/media/")):
                    continue
                devices[mount_path] = {
                    "path": mount_path,
                    "name": os.path.basename(mount_path) or mount_path,
                    "removable": True,
                }
    except OSError:
        return []
    return list(devices.values())


print(json.dumps(mounted_devices()))
