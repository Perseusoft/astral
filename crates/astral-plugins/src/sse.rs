//! A `text/event-stream` parser (SDK §6.2), fed with whatever chunk sizes the
//! transport hands over.
//!
//! The subset of the WHATWG algorithm a plugin stream uses: `event:` and
//! `data:` fields (several `data:` lines join with `\n`), `:` comments
//! (keepalives), `id:`/`retry:` and unknown fields ignored, a blank line
//! dispatches, `\n`, `\r\n` and `\r` all end a line, one leading space after
//! the colon is dropped, a leading BOM is skipped. An event with no `data` is
//! not dispatched. A pending line or event larger than the cap is an error —
//! the stream is then dropped rather than buffered without bound.

/// One dispatched event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SseEvent {
    /// The `event:` name, `message` when none was given.
    pub event: String,
    /// The joined `data:` lines.
    pub data: String,
}

/// The stream exceeded the parser's size cap or was not UTF-8.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SseError {
    /// Too large.
    #[error("event larger than {0} bytes")]
    TooLarge(usize),
    /// Not UTF-8.
    #[error("stream is not UTF-8")]
    NotUtf8,
}

/// Incremental parser.
#[derive(Debug)]
pub struct SseParser {
    buf: Vec<u8>,
    event: Option<String>,
    data: String,
    has_data: bool,
    max: usize,
    started: bool,
    skip_lf: bool,
}

impl SseParser {
    /// A parser refusing lines/events above `max` bytes.
    #[must_use]
    pub fn new(max: usize) -> Self {
        Self { buf: Vec::new(), event: None, data: String::new(), has_data: false, max, started: false, skip_lf: false }
    }

    /// Feed one chunk; returns the events it completed.
    ///
    /// # Errors
    ///
    /// [`SseError`] when the stream breaks a cap or is not UTF-8. The parser
    /// should then be discarded with its connection.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<SseEvent>, SseError> {
        self.buf.extend_from_slice(chunk);
        if !self.started {
            if self.buf.len() < 3 && b"\xEF\xBB\xBF".starts_with(&self.buf) {
                return Ok(Vec::new());
            }
            if self.buf.starts_with(b"\xEF\xBB\xBF") {
                self.buf.drain(..3);
            }
            self.started = true;
        }
        let mut out = Vec::new();
        let mut start = 0usize;
        let mut i = 0usize;
        while i < self.buf.len() {
            let b = self.buf[i];
            // The `\n` of a `\r\n` whose `\r` already ended the line, possibly
            // in the previous chunk.
            if std::mem::take(&mut self.skip_lf) && b == b'\n' {
                i += 1;
                start = i;
                continue;
            }
            if b == b'\n' || b == b'\r' {
                let line = std::str::from_utf8(&self.buf[start..i]).map_err(|_| SseError::NotUtf8)?.to_owned();
                self.line(&line, &mut out)?;
                self.skip_lf = b == b'\r';
                i += 1;
                start = i;
            } else {
                i += 1;
            }
        }
        self.buf.drain(..start);
        if self.buf.len() + self.data.len() > self.max {
            return Err(SseError::TooLarge(self.max));
        }
        Ok(out)
    }

    fn line(&mut self, line: &str, out: &mut Vec<SseEvent>) -> Result<(), SseError> {
        if line.is_empty() {
            if self.has_data {
                out.push(SseEvent {
                    event: self.event.take().unwrap_or_else(|| "message".to_owned()),
                    data: std::mem::take(&mut self.data),
                });
            }
            self.event = None;
            self.data.clear();
            self.has_data = false;
            return Ok(());
        }
        if line.starts_with(':') {
            return Ok(());
        }
        let (field, value) = match line.split_once(':') {
            Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
            None => (line, ""),
        };
        match field {
            "event" => self.event = Some(value.to_owned()),
            "data" => {
                if self.has_data {
                    self.data.push('\n');
                }
                self.data.push_str(value);
                self.has_data = true;
                if self.data.len() > self.max {
                    return Err(SseError::TooLarge(self.max));
                }
            }
            _ => {}
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STREAM: &str = "event: ready\ndata: {\"protocol\":\"astral-plugin/1\"}\n\n\
                          : keepalive\n\n\
                          event: playback_state\ndata: {\"playing\":true}\n\n\
                          event: bye\ndata: {\"reason\":\"quit\"}\n\n";

    fn names(evs: &[SseEvent]) -> Vec<&str> {
        evs.iter().map(|e| e.event.as_str()).collect()
    }

    #[test]
    fn the_sdk_stream_parses_in_one_chunk() {
        let mut p = SseParser::new(1 << 20);
        let evs = p.push(STREAM.as_bytes()).unwrap();
        assert_eq!(names(&evs), ["ready", "playback_state", "bye"]);
        assert_eq!(evs[1].data, "{\"playing\":true}");
    }

    #[test]
    fn any_chunking_gives_the_same_events() {
        let crlf = STREAM.replace('\n', "\r\n");
        for text in [STREAM.to_owned(), crlf, STREAM.replace('\n', "\r")] {
            for size in 1..=7 {
                let mut p = SseParser::new(1 << 20);
                let mut evs = Vec::new();
                for c in text.as_bytes().chunks(size) {
                    evs.extend(p.push(c).unwrap());
                }
                assert_eq!(names(&evs), ["ready", "playback_state", "bye"], "size {size}");
            }
        }
    }

    #[test]
    fn multi_line_data_joins_and_dataless_events_are_dropped() {
        let mut p = SseParser::new(1 << 20);
        let evs = p.push(b"\xEF\xBB\xBFdata:a\ndata: b\nid: 7\nretry: 10\n\nevent: x\n\ndata\n\n").unwrap();
        assert_eq!(evs.len(), 2);
        assert_eq!(evs[0], SseEvent { event: "message".into(), data: "a\nb".into() });
        assert_eq!(evs[1].data, "");
    }

    #[test]
    fn an_unbounded_event_is_refused() {
        let mut p = SseParser::new(64);
        assert!(p.push(&[b'x'; 100]).is_err());
        let mut p = SseParser::new(64);
        let mut r = Ok(Vec::new());
        for _ in 0..10 {
            r = p.push(b"data: 0123456789\n");
            if r.is_err() {
                break;
            }
        }
        assert_eq!(r, Err(SseError::TooLarge(64)));
    }
}
