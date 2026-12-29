import React from 'react'
import { BugOutlined, MailOutlined, GithubOutlined, SendOutlined } from '@ant-design/icons'
import { Input, Button, message } from 'antd'
import { translate } from 'react-switch-lang'
import { post } from './../api/fetch'

const { TextArea } = Input

// Catches the typos. The server's own check is stricter and has the last word.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const MAX_NAME = 100
const MAX_DESCRIPTION = 5000

const EMPTY_FORM = { name: '', email: '', description: '' }

// Outlives the page: the visitor may look at another one with the text unsent
// or the report still on its way.
let report = { form: EMPTY_FORM, problems: {}, failure: null, sending: false }
// The form on screen, if there is one.
let shown = null

const update = (changes) => {
  report = { ...report, ...changes }
  shown?.setState(report)
}

const showProblems = (problems) => {
  update({ problems, failure: null })
  shown?.fields[problems.email ? 'email' : 'description'].current?.focus()
}

const findProblems = ({ email, description }) => {
  const problems = {}
  if (email.trim() && !EMAIL.test(email.trim())) problems.email = 'email'
  if (!description.trim()) problems.description = 'empty'
  else if (description.trim().length > MAX_DESCRIPTION) problems.description = 'tooLong'
  return problems
}

class BugReportPage extends React.Component {
  state = report

  fields = { email: React.createRef(), description: React.createRef() }

  componentDidMount() {
    shown = this
    // An answer may have come while this form was out of sight.
    this.setState(report)
  }

  componentWillUnmount() {
    shown = null
  }

  handleChange = (field) => (e) => update({
    form: { ...report.form, [field]: e.target.value },
    problems: { ...report.problems, [field]: undefined },
    failure: null,
  })

  handleSubmit = async () => {
    const { t } = this.props
    const { pathname } = window.location
    const sent = report.form
    const problems = findProblems(sent)

    if (Object.keys(problems).length) {
      showProblems(problems)
      return
    }

    update({ sending: true, problems: {}, failure: null })

    try {
      await post('/bugreport/send', { ...sent, email: sent.email.trim() })
      message.success(t('pages.bugReport.sent'))
      // Unless more was typed while it was on its way.
      if (report.form === sent) update({ form: EMPTY_FORM })
    } catch (e) {
      if (e?.status === 422 && sent.email.trim()) showProblems({ email: 'email' })
      else update({ failure: e?.payload?.code === 'daily_limit' ? 'dailyLimit' : e?.status === 429 ? 'tooMany' : 'failed' })
      // On another page nobody sees what the form says.
      if (window.location.pathname !== pathname) message.error(t('pages.bugReport.notSent'), 8)
    } finally {
      update({ sending: false })
    }
  }

  // The field's own attributes, and the line under it when something is wrong.
  fieldProps = (field) => ({
    id: `bugreport-${field}`,
    value: this.state.form[field],
    onChange: this.handleChange(field),
    ref: this.fields[field],
    ...(this.state.problems[field]
      ? { 'aria-invalid': true, 'aria-describedby': `bugreport-${field}-problem` }
      : {}),
  })

  renderProblem = (field) => {
    const problem = this.state.problems[field]
    if (!problem) return null
    return (
      <p id={`bugreport-${field}-problem`} className='bugreport__problem' role='alert'>
        {this.props.t(`pages.bugReport.problems.${problem}`)}
      </p>
    )
  }

  render() {
    const { t } = this.props
    const { failure, sending } = this.state
    return (
      <div className='content'>
        <div className='bugreport'>
          <div className='bugreport__header'>
            <BugOutlined className='bugreport__icon' />
            <h1>{t('pages.bugReport.title')}</h1>
            <p>{t('pages.bugReport.intro')}</p>
          </div>

          <div className='bugreport__form'>
            <div className='bugreport__field'>
              <label htmlFor='bugreport-name'>{t('pages.bugReport.name')} <span>{t('pages.bugReport.nameNote')}</span></label>
              <Input {...this.fieldProps('name')} placeholder={t('pages.bugReport.namePlaceholder')} maxLength={MAX_NAME} />
            </div>

            <div className='bugreport__field'>
              <label htmlFor='bugreport-email'>{t('pages.bugReport.email')} <span>{t('pages.bugReport.emailNote')}</span></label>
              <Input {...this.fieldProps('email')} type='email' autoComplete='email' placeholder='your@email.com' />
              {this.renderProblem('email')}
            </div>

            <div className='bugreport__field'>
              <label htmlFor='bugreport-description'>{t('pages.bugReport.description')} <span className='required'>*</span></label>
              <TextArea
                {...this.fieldProps('description')}
                placeholder={t('pages.bugReport.descriptionPlaceholder')}
                rows={5}
              />
              {this.renderProblem('description')}
            </div>

            {failure ? (
              <p className='bugreport__problem bugreport__problem--form' role='alert'>
                {t(`pages.bugReport.failures.${failure}`)}
              </p>
            ) : null}

            <Button
              type='primary'
              size='large'
              className='bugreport__submit'
              onClick={this.handleSubmit}
              loading={sending}
              icon={<SendOutlined />}
            >
              {sending ? t('pages.bugReport.sending') : t('pages.bugReport.send')}
            </Button>
          </div>

          <div className='bugreport__contact'>
            <h2>{t('pages.bugReport.otherWays')}</h2>
            <div className='bugreport__contact-list'>
              <a href='mailto:ostaplvov@gmail.com' className='bugreport__contact-item'>
                <MailOutlined />
                <div>
                  <span className='bugreport__contact-label'>{t('pages.bugReport.email')}</span>
                  <span className='bugreport__contact-value'>ostaplvov@gmail.com</span>
                </div>
              </a>
              <a href='https://github.com/Satel14/react-tracker/issues' target='_blank' rel='noreferrer' className='bugreport__contact-item'>
                <GithubOutlined />
                <div>
                  <span className='bugreport__contact-label'>GitHub</span>
                  <span className='bugreport__contact-value'>{t('pages.bugReport.github')}</span>
                </div>
              </a>
            </div>
          </div>
        </div>
      </div>
    )
  }
}

export default translate(BugReportPage)
