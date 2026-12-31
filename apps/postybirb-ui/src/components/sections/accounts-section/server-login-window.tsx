/**
 * ServerLoginWindow - The login page of a website, open on the server and shown here.
 * For browsers, which cannot open another website and keep its cookies.
 */

import { Trans, useLingui } from '@lingui/react/macro';
import { Box, Button, Center, Loader, Stack, Text } from '@mantine/core';
import {
  LOGIN_WINDOW_CLOSED,
  LOGIN_WINDOW_COMMAND,
  LOGIN_WINDOW_CURSOR,
  LOGIN_WINDOW_FRAME,
  LOGIN_WINDOW_STATE,
} from '@postybirb/socket-events';
import { LOGIN_WINDOW_KEYS } from '@postybirb/types';
import type {
  AccountId,
  LoginWindowCommand,
  LoginWindowCursor,
  LoginWindowKey,
  LoginWindowState,
} from '@postybirb/types';
import {
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { v4 } from 'uuid';
import AppSocket from '../../../transports/websocket';
import { useLoginCheck } from './hooks/use-login-check';
import { LoginToolbar } from './login-toolbar';

/* eslint-disable lingui/no-unlocalized-strings */
const BACKSPACE = 'Backspace';
/* eslint-enable lingui/no-unlocalized-strings */

/** Keeps the hidden field from ever being empty, so that Backspace changes it. */
const FILLER = ' ';
const RESIZE_DELAY = 250;
const MOVE_INTERVAL = 40;
/** The time the server needs to tell which cursor belongs to the place that was tapped. */
const CURSOR_DELAY = 500;

type ConnectionState = 'connecting' | 'open' | 'closed';

type Command = LoginWindowCommand extends infer T
  ? T extends LoginWindowCommand
    ? Omit<T, 'id'>
    : never
  : never;

async function draw(canvas: HTMLCanvasElement, frame: ArrayBuffer) {
  const image = await createImageBitmap(
    new Blob([frame], { type: 'image/jpeg' }),
  );
  Object.assign(canvas, { width: image.width, height: image.height });
  canvas.getContext('2d')?.drawImage(image, 0, 0);
  image.close();
}

interface ServerLoginWindowProps {
  /** The URL of the login page */
  src: string;
  accountId: AccountId;
}

export function ServerLoginWindow({ src, accountId }: ServerLoginWindowProps) {
  const { t } = useLingui();
  // With the same id, the server gives back the page after the connection was lost.
  const [id] = useState(() => v4());
  const { account, currentUrl, setCurrentUrl, runLoginCheck } = useLoginCheck(
    accountId,
    src,
  );
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [attempt, setAttempt] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [cursor, setCursor] = useState<LoginWindowCursor>('default');

  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const keyboardRef = useRef<HTMLInputElement>(null);
  const cursorRef = useRef(cursor);
  const touchRef = useRef<{ x: number; y: number } | null>(null);
  const lastMoveRef = useRef(0);

  const send = useCallback(
    (command: Command) => {
      AppSocket.emit(LOGIN_WINDOW_COMMAND, { id, ...command });
    },
    [id],
  );

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;

    let isOpen = false;
    let timer: ReturnType<typeof setTimeout>;

    const getSize = () => ({
      width: Math.max(100, box.clientWidth),
      height: Math.max(100, box.clientHeight),
      scale: Math.min(2, Math.max(1, window.devicePixelRatio)),
    });

    const open = () => {
      isOpen = true;
      setConnection('connecting');
      // Whatever the canvas shows may belong to a page that is gone.
      if (canvasRef.current) canvasRef.current.width = 0;
      send({ type: 'open', accountId, url: src, ...getSize() });
    };

    // Opens the page as soon as there is room for it. In a hidden tab there is none.
    const observer = new ResizeObserver(() => {
      if (!box.clientWidth) return;
      if (!isOpen) {
        open();
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(
        () => send({ type: 'resize', ...getSize() }),
        RESIZE_DELAY,
      );
    });
    observer.observe(box);

    const handleReconnect = () => {
      if (isOpen) open();
    };
    const handleFrame = (
      windowId: string,
      frame: ArrayBuffer,
      confirm: () => void,
    ) => {
      if (windowId !== id || !canvasRef.current) return;
      setConnection('open');
      draw(canvasRef.current, frame).finally(confirm);
    };
    const handleState = (windowId: string, state: LoginWindowState) => {
      if (windowId !== id) return;
      setCurrentUrl(state.url || src);
      setIsLoading(state.isLoading);
      if (!state.isLoading) runLoginCheck();
    };
    const handleCursor = (windowId: string, value: LoginWindowCursor) => {
      if (windowId !== id) return;
      cursorRef.current = value;
      setCursor(value);
    };
    const handleClosed = (windowId: string) => {
      if (windowId === id) setConnection('closed');
    };

    AppSocket.on('connect', handleReconnect);
    AppSocket.on(LOGIN_WINDOW_FRAME, handleFrame);
    AppSocket.on(LOGIN_WINDOW_STATE, handleState);
    AppSocket.on(LOGIN_WINDOW_CURSOR, handleCursor);
    AppSocket.on(LOGIN_WINDOW_CLOSED, handleClosed);

    return () => {
      clearTimeout(timer);
      observer.disconnect();
      AppSocket.off('connect', handleReconnect);
      AppSocket.off(LOGIN_WINDOW_FRAME, handleFrame);
      AppSocket.off(LOGIN_WINDOW_STATE, handleState);
      AppSocket.off(LOGIN_WINDOW_CURSOR, handleCursor);
      AppSocket.off(LOGIN_WINDOW_CLOSED, handleClosed);
      send({ type: 'close' });
      // Fire a final login check when the page closes (user is done)
      runLoginCheck();
    };
  }, [accountId, attempt, id, runLoginCheck, send, setCurrentUrl, src]);

  const getPosition = ({
    clientX,
    clientY,
  }: {
    clientX: number;
    clientY: number;
  }) => {
    const box = canvasRef.current?.getBoundingClientRect();
    return { x: clientX - (box?.left ?? 0), y: clientY - (box?.top ?? 0) };
  };

  const handleMouse =
    (action: 'move' | 'down' | 'up') => (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (action === 'move') {
        if (Date.now() - lastMoveRef.current < MOVE_INTERVAL) return;
        lastMoveRef.current = Date.now();
      } else {
        // Keeps the focus where the keys are read.
        event.preventDefault();
      }
      send({
        type: 'mouse',
        action,
        ...getPosition(event),
        clicks: Math.min(3, action === 'move' ? 0 : event.detail),
      });
    };

  const handleClick = () => {
    const keyboard = keyboardRef.current;
    keyboard?.focus({ preventScroll: true });
    if (touchRef.current) {
      // Focusing opens the keyboard of a phone, which only text fields need.
      touchRef.current = null;
      setTimeout(() => {
        if (cursorRef.current !== 'text') keyboard?.blur();
      }, CURSOR_DELAY);
    }
  };

  const handleTouchStart = (event: TouchEvent) => {
    touchRef.current = getPosition(event.touches[0]);
  };

  // A tap arrives as mouse events too, so only scrolling is left to do.
  const handleTouchMove = (event: TouchEvent) => {
    const position = getPosition(event.touches[0]);
    const last = touchRef.current ?? position;
    touchRef.current = position;
    send({
      type: 'wheel',
      ...position,
      deltaX: last.x - position.x,
      deltaY: last.y - position.y,
    });
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    const isShortcut = event.ctrlKey || event.metaKey;
    // Text arrives through the field, and so does what is pasted.
    if (!LOGIN_WINDOW_KEYS.has(key) || (key.length === 1 && !isShortcut)) {
      return;
    }

    event.preventDefault();
    send({
      type: 'key',
      key: key as LoginWindowKey,
      modifiers: [
        ...(event.shiftKey ? (['shift'] as const) : []),
        ...(isShortcut ? (['control'] as const) : []),
        ...(event.altKey ? (['alt'] as const) : []),
      ],
    });
  };

  const handleInput = (event: FormEvent<HTMLInputElement>) => {
    const field = event.currentTarget;
    const text = field.value.slice(FILLER.length);
    if (text) {
      send({ type: 'text', text });
    } else if (field.value.length < FILLER.length) {
      send({ type: 'key', key: BACKSPACE, modifiers: [] });
    }
    field.value = FILLER;
  };

  return (
    <Box h="100%" style={{ display: 'flex', flexDirection: 'column' }}>
      <LoginToolbar
        account={account}
        url={currentUrl}
        isLoading={isLoading}
        onGoBack={() => send({ type: 'back' })}
        onGoForward={() => send({ type: 'forward' })}
        onRefresh={() => send({ type: 'reload' })}
        onCheckLogin={runLoginCheck}
      />

      <Box
        ref={boxRef}
        style={{
          flex: 1,
          position: 'relative',
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={(event) =>
            event.currentTarget.setPointerCapture(event.pointerId)
          }
          onMouseMove={handleMouse('move')}
          onMouseDown={handleMouse('down')}
          onMouseUp={handleMouse('up')}
          onClick={handleClick}
          onWheel={(event) =>
            send({
              type: 'wheel',
              ...getPosition(event),
              deltaX: event.deltaX,
              deltaY: event.deltaY,
            })
          }
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          style={{
            position: 'absolute',
            width: '100%',
            height: '100%',
            touchAction: 'none',
            cursor,
          }}
        />
        {/* Reads the keys for the page. As a password field, so that phones neither suggest nor learn words. */}
        <input
          ref={keyboardRef}
          type="password"
          aria-label={t`Keyboard input for the login page`}
          autoComplete="off"
          defaultValue={FILLER}
          onKeyDown={handleKeyDown}
          onInput={handleInput}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: 1,
            height: 1,
            padding: 0,
            border: 0,
            opacity: 0,
            pointerEvents: 'none',
            // Smaller text makes iPhones zoom in.
            fontSize: 16,
          }}
        />
        {connection !== 'open' && (
          <Center pos="absolute" inset={0}>
            {connection === 'connecting' ? (
              <Loader />
            ) : (
              <Stack align="center">
                <Text>
                  <Trans>The login page was closed</Trans>
                </Text>
                <Button onClick={() => setAttempt(attempt + 1)}>
                  <Trans>Open it again</Trans>
                </Button>
              </Stack>
            )}
          </Center>
        )}
      </Box>
    </Box>
  );
}
