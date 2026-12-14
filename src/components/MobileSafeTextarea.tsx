import React, { useEffect, useLayoutEffect, useRef } from 'react';

export interface MobileSafeTextareaProps
  extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'defaultValue' | 'onChange'> {
  value: string;
  onValueChange: (nextValue: string) => void;
}

/**
 * Android WebView & Mobile IME-safe Textarea.
 *
 * Why this exists:
 * On Android Chromium WebView (Gboard, Vivo/OriginOS, Samsung keyboards), React controlled
 * `<textarea value={state}>` re-syncs the DOM value and triggers parent layout re-renders while
 * Android's `InputConnection` holds an active IME composition span. That resets the IME buffer
 * and causes Backspace to require 2–3 taps to delete a single character.
 *
 * This wrapper keeps the DOM `<textarea>` uncontrolled during active typing/IME composition and
 * only writes `el.value` on true external programmatic updates (initial load, Undo/Redo, Replace
 * All, Format, Restore Draft).
 */
export const MobileSafeTextarea = React.forwardRef<HTMLTextAreaElement, MobileSafeTextareaProps>(
  function MobileSafeTextarea(
    {
      value,
      onValueChange,
      onCompositionStart,
      onCompositionEnd,
      onBlur,
      spellCheck,
      autoCorrect,
      autoComplete,
      autoCapitalize,
      enterKeyHint,
      className = '',
      ...rest
    },
    forwardedRef
  ) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    const lastEmittedRef = useRef<string>(value);
    const isComposingRef = useRef<boolean>(false);
    const pendingFlushRef = useRef<number | null>(null);
    const pendingDirtyRef = useRef<boolean>(false);
    const onValueChangeRef = useRef(onValueChange);
    onValueChangeRef.current = onValueChange;

    const setMergedRef = (node: HTMLTextAreaElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    };

    const clearPendingFlush = () => {
      if (pendingFlushRef.current !== null) {
        window.clearTimeout(pendingFlushRef.current);
        pendingFlushRef.current = null;
      }
    };

    useEffect(() => {
      return () => {
        clearPendingFlush();
      };
    }, []);

    // Only apply external programmatic changes (initial load, Undo/Redo, Replace All, etc.)
    // Never overwrite DOM value while the user is typing or mid-IME composition.
    useLayoutEffect(() => {
      const el = innerRef.current;
      if (!el) return;
      if (isComposingRef.current) return;
      if (value === lastEmittedRef.current || value === el.value) {
        lastEmittedRef.current = el.value;
        return;
      }

      const isFocused = document.activeElement === el;
      const prevStart = el.selectionStart;
      const prevEnd = el.selectionEnd;

      el.value = value;
      lastEmittedRef.current = value;

      if (isFocused && prevStart !== null && prevEnd !== null) {
        const clampedStart = Math.min(prevStart, value.length);
        const clampedEnd = Math.min(prevEnd, value.length);
        try {
          el.setSelectionRange(clampedStart, clampedEnd);
        } catch {
          // Ignore if browser disallows selection update
        }
      }
    }, [value]);

    const flushCurrentValue = (el: HTMLTextAreaElement | null) => {
      clearPendingFlush();
      pendingDirtyRef.current = false;
      if (!el) return;
      const next = el.value;
      lastEmittedRef.current = next;
      onValueChangeRef.current(next);
    };

    const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const el = e.currentTarget;
      const next = el.value;
      lastEmittedRef.current = next;

      const nativeEvent = e.nativeEvent as InputEvent | undefined;
      const composing = isComposingRef.current || Boolean(nativeEvent?.isComposing);

      if (composing) {
        // Avoid synchronous React parent re-renders mid-IME-composition so Android Backspace
        // deletes 1 character per tap cleanly; sync shortly after pause or immediately on commit/blur.
        pendingDirtyRef.current = true;
        clearPendingFlush();
        pendingFlushRef.current = window.setTimeout(() => {
          pendingFlushRef.current = null;
          pendingDirtyRef.current = false;
          if (innerRef.current) {
            const latest = innerRef.current.value;
            lastEmittedRef.current = latest;
            onValueChangeRef.current(latest);
          }
        }, 120);
        return;
      }

      clearPendingFlush();
      pendingDirtyRef.current = false;
      onValueChangeRef.current(next);
    };

    const handleCompositionStart = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
      isComposingRef.current = true;
      onCompositionStart?.(e);
    };

    const handleCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
      isComposingRef.current = false;
      flushCurrentValue(e.currentTarget);
      onCompositionEnd?.(e);
    };

    const handleBlur = (e: React.FocusEvent<HTMLTextAreaElement>) => {
      const hadPending = pendingDirtyRef.current || pendingFlushRef.current !== null;
      isComposingRef.current = false;
      if (hadPending || e.currentTarget.value !== lastEmittedRef.current) {
        flushCurrentValue(e.currentTarget);
      }
      onBlur?.(e);
    };

    return (
      <textarea
        {...rest}
        ref={setMergedRef}
        defaultValue={value}
        onChange={handleChange}
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
        onBlur={handleBlur}
        spellCheck={spellCheck ?? false}
        autoCorrect={autoCorrect ?? 'off'}
        autoComplete={autoComplete ?? 'off'}
        autoCapitalize={autoCapitalize ?? 'off'}
        enterKeyHint={enterKeyHint ?? 'enter'}
        data-gramm="false"
        data-enable-grammarly="false"
        className={`select-text ${className}`.trim()}
      />
    );
  }
);
