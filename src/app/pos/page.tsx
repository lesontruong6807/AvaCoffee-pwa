'use client';

import React from 'react';
import MobilePosView from './MobilePosView';

// AVA Coffee Hóc Môn không dùng máy POS (app .exe): luôn dùng giao diện POS web/điện thoại/APK
export default function PosPage() {
  return <MobilePosView />;
}
