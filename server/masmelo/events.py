"""Avisos en vivo (SSE) entre dispositivos."""
import queue, threading


class Hub:
    LIMIT = 32

    def __init__(self):
        self.lock = threading.Lock()
        self.listeners = set()

    def join(self):
        with self.lock:
            if len(self.listeners) >= self.LIMIT:
                return None
            q = queue.Queue(maxsize=200)
            self.listeners.add(q)
            return q

    def leave(self, q):
        with self.lock:
            self.listeners.discard(q)

    def publish(self, **event):
        with self.lock:
            targets = list(self.listeners)
        for q in targets:
            try:
                q.put_nowait(event)
            except queue.Full:          # cliente atascado: se corta y volverá a comparar al reconectar
                self.leave(q)

    def close(self):
        self.publish(type="bye")
