import { useState } from "react";
import { Badge, Banner, Button, Card, Chip, EmptyState, Field, LoginIllustration, Logo, Skeleton } from "./index.jsx";

export default function UiShowcase() {
  const [val, setVal] = useState("");
  return (
    <main>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 16 }}>
        <Logo />
        <a href="/"><Button variant="ghost">Back to app</Button></a>
      </div>

      <Card style={{ marginBottom: 16 }}>
        <h2>Buttons</h2>
        <div className="row">
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <h2>Fields (floating labels)</h2>
        <Field id="ui-f1" label="Email address" type="email" value={val} onChange={(e) => setVal(e.target.value)} />
        <Field id="ui-f2" label="Password with error" type="password" value="123" onChange={() => {}} error="Password must be at least 10 characters." />
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <h2>Chips & Badges</h2>
        <div className="row">
          <Chip>Paracetamol 500 mg</Chip>
          <Chip>Telugu (te-IN)</Chip>
          <Badge tone="neutral">Draft</Badge>
          <Badge tone="success">Approved</Badge>
          <Badge tone="warning">Check dose</Badge>
          <Badge tone="danger">Allergy</Badge>
          <Badge tone="voice">Voice</Badge>
        </div>
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <h2>Banners</h2>
        <Banner tone="info">Saved offline — will retry when reconnected.</Banner>
        <Banner tone="success">Instructions released to patient.</Banner>
        <Banner tone="warning">This device has no Telugu voice installed.</Banner>
        <Banner tone="danger">Patient is allergic to penicillin.</Banner>
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <h2>Skeleton & EmptyState</h2>
        <div style={{ display: "grid", gap: 10, marginBottom: 16 }}>
          <Skeleton width="60%" height={24} />
          <Skeleton width="100%" height={20} />
        </div>
        <EmptyState title="No open alerts" description="Reception alerts will appear here when reported." action={<Button variant="secondary">Refresh</Button>} />
      </Card>

      <Card>
        <h2>Illustration</h2>
        <LoginIllustration />
      </Card>
    </main>
  );
}
