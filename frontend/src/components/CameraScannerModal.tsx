import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { Camera, X, RefreshCw, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Modal, Button, Badge } from './ui';

interface CameraScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => Promise<{ matched: boolean; label: string }> | { matched: boolean; label: string };
}

export function CameraScannerModal({ open, onClose, onDetected }: CameraScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const mountedRef = useRef(true);

  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [continuous, setContinuous] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [status, setStatus] = useState<{ matched: boolean; label: string; code: string } | null>(null);

  const stopCamera = () => {
    try {
      controlsRef.current?.stop();
    } catch {
      // ignore
    }
    controlsRef.current = null;
    const vid = videoRef.current;
    if (vid?.srcObject) {
      const stream = vid.srcObject as MediaStream;
      stream.getTracks().forEach((t) => {
        try { t.stop(); } catch { /* ignore */ }
      });
      vid.srcObject = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    if (!open) {
      stopCamera();
      setStatus(null);
      setError('');
      return;
    }

    let cancelled = false;
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
    ]);
    const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 180 });

    const start = async () => {
      setError('');
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera API is unavailable. Use HTTPS or localhost in a modern browser (Chrome, Safari, Edge).');
        return;
      }
      try {
        const devices = await BrowserMultiFormatReader.listVideoInputDevices();
        if (!cancelled && mountedRef.current) {
          setCameras(devices);
        }
        const preferred =
          selectedDeviceId ||
          devices.find((d) => /back|rear|environment/i.test(d.label))?.deviceId ||
          devices[0]?.deviceId ||
          undefined;

        if (!videoRef.current || cancelled) return;

        const controls = await reader.decodeFromVideoDevice(
          preferred,
          videoRef.current,
          async (result, _err) => {
            if (!result || cancelled || !mountedRef.current) return;
            const code = result.getText().trim();
            if (!code) return;

            // Duplicate scan debounce (1.6 seconds per identical barcode)
            const now = Date.now();
            if (lastScanRef.current.code === code && now - lastScanRef.current.at < 1600) {
              return;
            }
            lastScanRef.current = { code, at: now };

            const outcome = await onDetected(code);
            if (!mountedRef.current || cancelled) return;
            setStatus({ ...outcome, code });
            if (!continuous && outcome.matched) {
              stopCamera();
              onClose();
            }
          }
        );
        if (cancelled) {
          controls.stop();
        } else {
          controlsRef.current = controls;
        }
      } catch (err: any) {
        if (cancelled) return;
        const name = err?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setError('Camera permission denied. Allow camera access in your browser site settings and retry.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setError('No camera was detected on this device. You can still use manual search or a USB scanner.');
        } else if (name === 'NotReadableError') {
          setError('Camera is currently busy in another app. Close the other app and try again.');
        } else {
          setError(err?.message || 'Unable to initialize camera scanner.');
        }
      }
    };

    start();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedDeviceId]);

  const handleClose = () => {
    stopCamera();
    onClose();
  };

  return (
    <Modal open={open} onClose={handleClose} title="Camera Barcode Scanner" size="md">
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap gap-1">
            {['EAN-13', 'EAN-8', 'UPC', 'CODE-128', 'CODE-39'].map((fmt) => (
              <Badge key={fmt} tone="slate" className="text-[10px] px-2">{fmt}</Badge>
            ))}
          </div>
          <label className="inline-flex items-center gap-1.5 font-semibold text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={continuous}
              onChange={(e) => setContinuous(e.target.checked)}
              className="accent-primary"
            />
            Continuous Scan
          </label>
        </div>

        {cameras.length > 1 && (
          <div className="flex items-center gap-2 text-xs">
            <Camera className="w-4 h-4 text-primary shrink-0" />
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="flex-1 h-9 px-2.5 rounded-xl border border-borderc bg-surface-elevated text-ink"
            >
              {cameras.map((c, idx) => (
                <option key={c.deviceId} value={c.deviceId}>
                  {c.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="relative rounded-2xl overflow-hidden bg-slate-950 aspect-[4/3] border border-borderc flex items-center justify-center">
          <video ref={videoRef} playsInline muted autoPlay className="w-full h-full object-cover" />
          {/* Targeting reticle */}
          {!error && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-3/4 h-28 rounded-xl border-2 border-teal-400/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.42)] relative">
                <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-amber-400/90 animate-pulse" />
              </div>
            </div>
          )}
          {error && (
            <div className="absolute inset-0 bg-slate-950/92 p-6 flex flex-col items-center justify-center text-center text-white gap-3">
              <AlertTriangle className="w-10 h-10 text-amber-400" />
              <p className="text-sm font-medium max-w-sm leading-relaxed">{error}</p>
              <Button variant="secondary" size="sm" onClick={() => setSelectedDeviceId((v) => v + '')}>
                <RefreshCw className="w-3.5 h-3.5" /> Retry
              </Button>
            </div>
          )}
        </div>

        {status && (
          <div
            className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
              status.matched
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
            }`}
          >
            {status.matched ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span className="truncate">
              [{status.code}] {status.label}
            </span>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={handleClose}>
            <X className="w-4 h-4" /> Close Camera
          </Button>
        </div>
      </div>
    </Modal>
  );
}
