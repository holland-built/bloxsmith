package democleanup

import (
	"bufio"
	"context"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
)

// Cmd is one external command: tofu, ssh, rsync.
type Cmd struct {
	Name  string
	Args  []string
	Dir   string
	Env   []string // added to a minimal environment, never the whole of ours
	Stdin string
	// Errs, when set, gets stderr by itself, so JSON on stdout stays whole.
	// Unset, both streams go to line as before.
	Errs func(string)
}

// Runner runs a command and hands each output line to line. Tests swap it out.
type Runner interface {
	Run(ctx context.Context, c Cmd, line func(string)) error
}

// ExecRunner runs real commands. Output from stdout and stderr is merged.
type ExecRunner struct{}

func (ExecRunner) Run(ctx context.Context, c Cmd, line func(string)) error {
	cmd := exec.CommandContext(ctx, c.Name, c.Args...)
	cmd.Dir = c.Dir
	// Only what the tools need. Our own environment can hold other secrets.
	env := []string{}
	for _, k := range []string{"PATH", "HOME", "USER", "LANG", "SSH_AUTH_SOCK", "TMPDIR"} {
		if v, ok := os.LookupEnv(k); ok {
			env = append(env, k+"="+v)
		}
	}
	cmd.Env = append(env, c.Env...)
	if c.Stdin != "" {
		cmd.Stdin = strings.NewReader(c.Stdin)
	}
	var wg sync.WaitGroup
	// pipe hands each line written to it to fn.
	pipe := func(fn func(string)) *io.PipeWriter {
		pr, pw := io.Pipe()
		wg.Add(1)
		go func() {
			defer wg.Done()
			sc := bufio.NewScanner(pr)
			sc.Buffer(make([]byte, 64*1024), 1024*1024)
			for sc.Scan() {
				fn(sc.Text())
			}
			_, _ = io.Copy(io.Discard, pr)
		}()
		return pw
	}
	out := pipe(line)
	errs := out
	if c.Errs != nil {
		errs = pipe(c.Errs)
	}
	cmd.Stdout, cmd.Stderr = out, errs
	err := cmd.Run()
	_ = out.Close()
	_ = errs.Close()
	wg.Wait()
	return err
}

// redactor replaces every secret in a line with a fixed mark. Secrets shorter
// than 8 characters are ignored so ordinary words are never blanked out.
type redactor []string

func (r redactor) clean(s string) string {
	for _, sec := range r {
		if len(sec) >= 8 {
			s = strings.ReplaceAll(s, sec, "[hidden]")
		}
	}
	return s
}
