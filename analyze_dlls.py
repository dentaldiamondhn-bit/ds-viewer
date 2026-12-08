#!/usr/bin/env python3
"""
Analyze DLL files for USB command sequences used in X-ray sensor capture.
Searches for command bytes 0xb5, 0xb6, 0xb7, 0xb8, 0xbe and related USB patterns.
"""
import pefile
import struct
import os

def analyze_dll(dll_path):
    """Analyze a DLL for USB command patterns."""
    print(f"\n{'='*60}")
    print(f"Analyzing: {os.path.basename(dll_path)}")
    print(f"{'='*60}")
    
    try:
        pe = pefile.PE(dll_path)
    except Exception as e:
        print(f"Error loading PE: {e}")
        return
    
    # Get all sections
    for section in pe.sections:
        section_name = section.Name.decode('utf-8', errors='ignore').rstrip('\x00')
        if section_name in ['.text', '.code', '.data', '.rdata', '.rsrc']:
            data = section.get_data()
            
            # Search for command bytes
            commands = {
                0xb5: 'CMD_B5',
                0xb6: 'CMD_B6', 
                0xb7: 'CMD_B7',
                0xb8: 'CMD_B8',
                0xbe: 'CMD_BE',
                0xbc: 'CMD_BC',
                0xbd: 'CMD_BD',
            }
            
            for cmd_byte, cmd_name in commands.items():
                # Search for the byte
                positions = []
                start = 0
                while True:
                    pos = data.find(bytes([cmd_byte]), start)
                    if pos == -1:
                        break
                    positions.append(pos)
                    start = pos + 1
                
                if positions:
                    print(f"  {cmd_name} (0x{cmd_byte:02x}) found at {len(positions)} locations in {section_name}:")
                    for p in positions[:5]:  # Show first 5
                        # Show context around the byte
                        ctx_start = max(0, p - 8)
                        ctx_end = min(len(data), p + 16)
                        context = data[ctx_start:ctx_end]
                        hex_ctx = ' '.join(f'{b:02x}' for b in context)
                        offset = section.PointerToRawData + p
                        print(f"    File offset 0x{offset:08x} (VA 0x{section.VirtualAddress + p:08x}): {hex_ctx}")
                    if len(positions) > 5:
                        print(f"    ... and {len(positions) - 5} more")
            
            # Also search for USB control transfer patterns
            # Vendor requests typically use 0x40 (OUT) or 0xC0 (IN) for bmRequestType
            usb_patterns = [
                (b'\x40\xb5', 'Vendor OUT CMD_B5'),
                (b'\x40\xb6', 'Vendor OUT CMD_B6'),
                (b'\x40\xb7', 'Vendor OUT CMD_B7'),
                (b'\x40\xb8', 'Vendor OUT CMD_B8'),
                (b'\x40\xbe', 'Vendor OUT CMD_BE'),
                (b'\xc0\xb5', 'Vendor IN CMD_B5'),
                (b'\xc0\xb6', 'Vendor IN CMD_B6'),
                (b'\xc0\xb7', 'Vendor IN CMD_B7'),
                (b'\xc0\xb8', 'Vendor IN CMD_B8'),
                (b'\xc0\xbe', 'Vendor IN CMD_BE'),
            ]
            
            for pattern, desc in usb_patterns:
                pos = data.find(pattern)
                if pos != -1:
                    offset = section.PointerToRawData + pos
                    print(f"  USB Pattern '{desc}' found at offset 0x{offset:08x} in {section_name}")

def main():
    sensor_dir = r"C:\opencode\DS-Viewer\legacy-ds-viewer\Sensor"
    dlls = ['HDR700.dll', 'sensor_io.dll', 'SnapDS.dll', 'Scilib21.dll']
    
    for dll in dlls:
        path = os.path.join(sensor_dir, dll)
        if os.path.exists(path):
            analyze_dll(path)
        else:
            print(f"\n{dll} not found at {path}")

if __name__ == '__main__':
    main()