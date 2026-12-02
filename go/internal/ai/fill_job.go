package ai

import "encoding/json"

// fillJobTool is the one tool that answers a job instead of a question: "add
// www pointing to 10.250.1.20". It reads nothing and writes nothing. It hands
// back an Automate job and its answers, checked by the JobCheck the server
// gives (the same jobs and answers as Automate's Describe a job), and the Ask
// AI page shows that job's own form, filled in. The person presses Preview and
// then the job's button, through the same code as on Automate, so the model
// can never make a change itself.
const fillJobTool = "fill_job"

func (s *Service) fillJob(args map[string]any) (result string, filled map[string]any, refused string) {
	if s.jobs == nil {
		return "Tool error: filling in a job is not available here.", nil, ""
	}
	job, _ := args["job"].(string)
	answers, _ := args["answers"].(map[string]any)
	filled, refused = s.jobs(job, answers)
	if filled == nil {
		if refused == "" {
			refused = "That job could not be filled in."
		}
		return "Refused: " + refused + " Say so in your answer, in those words.", nil, refused
	}
	b, _ := json.Marshal(filled)
	return "The form is filled in and shown under your answer: " + string(b) +
		". Nothing has changed. Tell the person to check it and press Preview. Never say it is done.", filled, ""
}
