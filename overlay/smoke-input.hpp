#pragma once
#include <Windows.h>

// Only the bridge test stages ReShade as dxgi.dll. Other smoke runs still
// load the standalone DLL and receive no synthetic messages.
struct smoke_input {
    bool test_f8;
    smoke_input() {
        char option[2] = {};
        test_f8 = GetEnvironmentVariableA("DLSS_LAB_TEST_F8", option, 2) == 1 && option[0] == '1';
    }
    HMODULE load_reshade() const {
        return LoadLibraryExW(test_f8 ? L"dxgi.dll" : L"ReShade64.dll", nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
    }
    void pump(HWND window, int frame) const {
        if (!test_f8) return;
        // Open, close and reopen via this test window's normal message queue.
        if (frame == 24 || frame == 245 || frame == 270) PostMessageW(window, WM_KEYDOWN, VK_F8, 0x420001);
        if (frame == 26 || frame == 247 || frame == 272) PostMessageW(window, WM_KEYUP, VK_F8, 0xc0420001);
    }
};
